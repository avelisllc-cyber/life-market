import type Stripe from 'stripe';
import { reportUnconfirmedPayment } from '@/lib/admin-alerts';
import type { getServiceClient } from '@/lib/supabase/service';

export async function cleanupBookingHolds(
  service: NonNullable<ReturnType<typeof getServiceClient>>,
  stripe: Stripe,
  bookingId?: string,
): Promise<{ processed: number; failures: number }> {
  const now = new Date().toISOString();
  const retryBefore = new Date(Date.now() - 2 * 60 * 1000).toISOString();
  const query = service.from('bookings')
    .select('id')
    .eq('status', 'pending_payment').eq('payment_status', 'pending')
    .lte('hold_expires_at', now).or(`hold_cleanup_attempted_at.is.null,hold_cleanup_attempted_at.lt.${retryBefore}`)
    .order('hold_expires_at').limit(50);
  if (bookingId) query.eq('id', bookingId);
  const { data: expired, error } = await query;
  if (error) {
    throw new Error(`Could not load expired booking holds: ${error.message}`);
  }
  let failures = 0;
  for (const candidate of expired ?? []) {
    try {
      const { data: booking, error: claimError } = await service.from('bookings')
        .update({ hold_expiration_processing: true, hold_cleanup_attempted_at: now })
        .eq('id', candidate.id).eq('status', 'pending_payment').eq('payment_status', 'pending')
        .lte('hold_expires_at', now)
        .select('id, stripe_checkout_session_id, checkout_parameters, checkout_started_at').maybeSingle();
      if (claimError) throw claimError;
      if (!booking) continue;

      if (booking.checkout_parameters || booking.stripe_checkout_session_id) {
        let session: Stripe.Checkout.Session;
        if (booking.stripe_checkout_session_id) {
          session = await stripe.checkout.sessions.retrieve(booking.stripe_checkout_session_id);
        } else {
          if (!booking.checkout_started_at ||
              Date.now() - Date.parse(booking.checkout_started_at) >= 23 * 60 * 60 * 1000) {
            throw new Error('Unlinked checkout is too old for safe idempotent recovery; manual reconciliation required.');
          }
          session = await stripe.checkout.sessions.create(
            booking.checkout_parameters as Stripe.Checkout.SessionCreateParams,
            { idempotencyKey: `booking-checkout-${booking.id}` },
          );
          const { data: linked, error: linkError } = await service.from('bookings')
            .update({ stripe_checkout_session_id: session.id })
            .eq('id', booking.id).eq('status', 'pending_payment').eq('payment_status', 'pending')
            .eq('hold_expiration_processing', true).select('id').maybeSingle();
          if (linkError) throw linkError;
          if (!linked) continue;
        }
        if (session.status === 'open') session = await stripe.checkout.sessions.expire(session.id);
        if (session.status !== 'expired') {
          console.error('Checkout still requires payment reconciliation:', booking.id, session.id, session.status);
          // Paid, yet still unconfirmed: the webhook did not arrive or failed.
          if (session.status === 'complete') {
            await reportUnconfirmedPayment(service, session, 'The payment was not recorded before the time slot hold ran out.');
          }
          failures++;
          continue;
        }
      }
      const { error: cancelError } = await service.from('bookings')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
        .eq('id', booking.id).eq('status', 'pending_payment').eq('payment_status', 'pending')
        .eq('hold_expiration_processing', true);
      if (cancelError) throw cancelError;
    } catch (cleanupError) {
      failures++;
      console.error('Could not safely release booking hold:', candidate.id, cleanupError);
    }
  }
  return { processed: expired?.length ?? 0, failures };
}
