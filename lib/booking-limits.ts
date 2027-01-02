import type { getServiceClient } from '@/lib/supabase/service';

// An unpaid hold blocks a Pro's calendar, so each customer gets only a few.
export const MAX_ACTIVE_HOLDS = 3;
export const MAX_UNPAID_PER_DAY = 10;
export const HOLD_RENEW_WINDOW_MS = 60 * 60 * 1000;
export const HOLD_LIMIT_MESSAGE = 'You have too many unpaid bookings. Finish paying for one, or try again later.';

/**
 * The customer's unpaid card bookings: holds that still block a slot, and all
 * attempts from the last 24 hours. Null when they could not be counted.
 */
export async function countUnpaidHolds(
  service: NonNullable<ReturnType<typeof getServiceClient>>,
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
