import type { getServiceClient } from '@/lib/supabase/service';

// An unpaid hold blocks a Pro's calendar, so each customer gets only a few.
export const MAX_ACTIVE_HOLDS = 3;
export const MAX_UNPAID_PER_DAY = 10;
export const HOLD_RENEW_WINDOW_MS = 60 * 60 * 1000;
export const HOLD_LIMIT_MESSAGE = 'You have too many unpaid bookings. Finish paying for one, or try again later.';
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

/**
 * Gives a customer's expired, unpaid hold another 15 minutes. The caller decides
 * whether the booking may be renewed; this applies the limit and the cleanup lock.
 * 'gone' means the hold can no longer be renewed.
 */
export async function renewExpiredHold(
  service: ServiceClient,
  hold: { id: string; hold_expires_at: string | null },
  customerId: string,
): Promise<{ holdExpiresAt: string } | 'limit' | 'gone' | 'failed'> {
  const before = await countUnpaidHolds(service, customerId);
  if (!before) return 'failed';
  if (before.active >= MAX_ACTIVE_HOLDS) return 'limit';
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
  if (after && after.active > MAX_ACTIVE_HOLDS) {
    const { error: undoError } = await service.from('bookings')
      .update({ hold_expires_at: hold.hold_expires_at })
      .eq('id', hold.id).eq('status', 'pending_payment').eq('payment_status', 'pending');
    if (undoError) console.error('Could not undo a booking hold over the limit:', undoError.message);
    return 'limit';
  }
  return { holdExpiresAt: data.hold_expires_at };
}
