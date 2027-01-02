import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';
import type { getServiceClient } from '@/lib/supabase/service';

// An unpaid hold blocks a Pro's calendar, so each customer gets only a few.
export const MAX_ACTIVE_HOLDS = 3;
export const MAX_UNPAID_PER_DAY = 10;
// The same for one internet connection, counting all accounts together, so that
// extra accounts do not help. Customers who have paid before are not counted here.
export const NETWORK_LIMITS = { active: 5, daily: 20, activePerPro: 3, dailyPerPro: 6 };
export const HOLD_RENEW_WINDOW_MS = 60 * 60 * 1000;
export const HOLD_LIMIT_MESSAGE = 'You have too many unpaid bookings. Finish paying for one, or try again later.';
export const NETWORK_LIMIT_MESSAGE = 'There are too many unpaid bookings from your internet connection. Please try again later.';
export const HOLD_ENDED_MESSAGE = 'Your reservation time has ended. Please book again.';
export const PAYMENT_PROCESSING_MESSAGE = 'Your payment is being processed. Check My Bookings again in a few minutes.';
export const ALREADY_PAID_MESSAGE = 'This booking is already paid. Reload the page to see it.';

type ServiceClient = NonNullable<ReturnType<typeof getServiceClient>>;

/**
 * The customer's unpaid card bookings: holds that still block a slot, and all
 * attempts from the last 24 hours. Null when they could not be counted.
 */
export async function countUnpaidHolds(
  service: ServiceClient,
  customerId: string,
): Promise<{ active: number; daily: number } | null> {
  const now = Date.now();
  const { data, error } = await service.from('bookings')
    .select('status, hold_expires_at')
    .eq('customer_id', customerId).eq('payment_mode', 'stripe').eq('payment_status', 'pending')
    .gte('created_at', new Date(now - 24 * 60 * 60 * 1000).toISOString());
  if (error || !data) {
    console.error('Could not count unpaid booking holds:', error?.message);
    return null;
  }
  return {
    active: data.filter((row) => row.status === 'pending_payment' && Date.parse(row.hold_expires_at) > now).length,
    daily: data.length,
  };
}

// The first four groups of an IPv6 address. One customer line usually gets all
// addresses under them, so they count as one connection.
function ipv6Prefix(address: string): string {
  const [head, tail] = address.split('%')[0].split('::');
  const groups = head ? head.split(':') : [];
  if (tail !== undefined) {
    const end = tail ? tail.split(':') : [];
    const endLength = end.length + (end.at(-1)?.includes('.') ? 1 : 0);
    while (groups.length + endLength < 8) groups.push('0');
    groups.push(...end);
  }
  return groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16)).join(':');
}

/**
 * A one-way code of the customer's internet connection. Null when it is unknown.
 * Vercel writes this header itself, so a customer cannot fake it there. Another
 * host needs another header: see SUPABASE_SETUP.md, "Booking hold limits".
 */
function holdNetwork(headers: Headers): string | null {
  const secret = process.env.SUPABASE_SERVICE_ROLE_KEY;
  let address = headers.get('x-vercel-forwarded-for')?.split(',')[0].trim() ?? '';
  address = address.replace(/^::ffff:(?=\d+\.)/i, '');
  const version = isIP(address);
  if (!secret || !version) return null;
  return createHmac('sha256', secret)
    .update(`booking-hold-network:${version === 6 ? ipv6Prefix(address) : address}`)
    .digest('hex');
}

/**
 * The connection to hold this customer to, or null when only the account limits
 * apply: the connection is unknown, or the customer has paid for a booking before.
 */
export async function limitedNetwork(
  service: ServiceClient,
  headers: Headers,
  customerId: string,
): Promise<string | null> {
  const network = holdNetwork(headers);
  if (!network) return null;
  const { data, error } = await service.from('bookings')
    .select('id').eq('customer_id', customerId).eq('payment_mode', 'stripe').eq('payment_status', 'paid')
    .limit(1);
  if (error) {
    console.error('Could not check for an earlier paid booking:', error.message);
    return null;
  }
  return data?.length ? null : network;
}

type NetworkHold = { provider_id: string; status: string; payment_status: string; hold_expires_at: string | null };

// Unpaid holds of one connection in the last 24 hours, for all Pros and for one.
// Null when they could not be counted: a customer is not blocked for that.
async function countNetworkHolds(service: ServiceClient, network: string, providerId: string) {
  const now = Date.now();
  const { data, error } = await service.from('booking_hold_sources')
    .select('bookings!inner(provider_id, status, payment_status, hold_expires_at)')
    .eq('network_hash', network)
    .gte('created_at', new Date(now - 24 * 60 * 60 * 1000).toISOString());
  if (error || !data) {
    console.error('Could not count booking holds for a connection:', error?.message);
    return null;
  }
  const unpaid = (data as unknown as { bookings: NetworkHold }[])
    .map((row) => row.bookings)
    .filter((booking) => booking.payment_status === 'pending');
  const forPro = unpaid.filter((booking) => booking.provider_id === providerId);
  const active = (bookings: NetworkHold[]) => bookings.filter((booking) =>
    booking.status === 'pending_payment' && Date.parse(booking.hold_expires_at ?? '') > now).length;
  return { active: active(unpaid), daily: unpaid.length, activePerPro: active(forPro), dailyPerPro: forPro.length };
}

/** Whether this connection may not start another hold with this Pro. */
export async function networkLimitReached(
  service: ServiceClient,
  network: string,
  providerId: string,
): Promise<boolean> {
  const count = await countNetworkHolds(service, network, providerId);
  return !!count && (count.active >= NETWORK_LIMITS.active || count.daily >= NETWORK_LIMITS.daily ||
    count.activePerPro >= NETWORK_LIMITS.activePerPro || count.dailyPerPro >= NETWORK_LIMITS.dailyPerPro);
}

/**
 * Remembers which connection made a hold, then counts again so that parallel
 * requests cannot pass the limit. True means the hold must be undone.
 */
export async function recordNetworkHold(
  service: ServiceClient,
  network: string,
  bookingId: string,
  providerId: string,
  kind: 'new' | 'renewal',
): Promise<boolean> {
  const { error } = await service.from('booking_hold_sources').upsert(
    { booking_id: bookingId, network_hash: network },
    { onConflict: 'booking_id,network_hash', ignoreDuplicates: true },
  );
  if (error) {
    console.error('Could not record the connection of a booking hold:', error.message);
    return false;
  }
  const count = await countNetworkHolds(service, network, providerId);
  if (!count) return false;
  // A renewal is not a new attempt, so only the active limits apply to it.
  return count.active > NETWORK_LIMITS.active || count.activePerPro > NETWORK_LIMITS.activePerPro ||
    (kind === 'new' && (count.daily > NETWORK_LIMITS.daily || count.dailyPerPro > NETWORK_LIMITS.dailyPerPro));
}

/**
 * Gives a customer's expired, unpaid hold another 15 minutes. The caller decides
 * whether the booking may be renewed; this applies the limits and the cleanup lock.
 * 'gone' means the hold can no longer be renewed.
 */
export async function renewExpiredHold(
  service: ServiceClient,
  hold: { id: string; hold_expires_at: string | null; provider_id: string },
  customerId: string,
  network: string | null,
): Promise<{ holdExpiresAt: string } | 'limit' | 'network-limit' | 'gone' | 'failed'> {
  const before = await countUnpaidHolds(service, customerId);
  if (!before) return 'failed';
  if (before.active >= MAX_ACTIVE_HOLDS) return 'limit';
  if (network) {
    const count = await countNetworkHolds(service, network, hold.provider_id);
    if (count && (count.active >= NETWORK_LIMITS.active || count.activePerPro >= NETWORK_LIMITS.activePerPro)) {
      return 'network-limit';
    }
  }
  const { data, error } = await service.from('bookings')
    .update({ hold_expires_at: new Date(Date.now() + 15 * 60 * 1000).toISOString() })
    .eq('id', hold.id).eq('customer_id', customerId)
    .eq('status', 'pending_payment').eq('payment_status', 'pending')
    // Once the cleanup job has claimed a hold it will be cancelled: do not extend it.
    .eq('hold_expiration_processing', false)
    .select('id, hold_expires_at').maybeSingle();
  if (error) {
    console.error('Could not re-extend expired booking hold:', error.message);
    return 'failed';
  }
  if (!data) return 'gone';
  // Count again now that the hold is written, so parallel requests cannot pass the limit.
  const after = await countUnpaidHolds(service, customerId);
  const overAccount = !!after && after.active > MAX_ACTIVE_HOLDS;
  const overNetwork = !overAccount && !!network &&
    await recordNetworkHold(service, network, hold.id, hold.provider_id, 'renewal');
  if (overAccount || overNetwork) {
    const { error: undoError } = await service.from('bookings')
      .update({ hold_expires_at: hold.hold_expires_at })
      .eq('id', hold.id).eq('status', 'pending_payment').eq('payment_status', 'pending');
    if (undoError) console.error('Could not undo a booking hold over the limit:', undoError.message);
    return overAccount ? 'limit' : 'network-limit';
  }
  return { holdExpiresAt: data.hold_expires_at };
}
