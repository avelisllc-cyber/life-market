import 'server-only';

import type Stripe from 'stripe';
import { reportUnconfirmedPayment } from '@/lib/admin-alerts';
import type { getServiceClient } from '@/lib/supabase/service';

type ServiceClient = NonNullable<ReturnType<typeof getServiceClient>>;
type ReconciliationResult =
  | { ok: true; status: 'paid' | 'pending' }
  | { ok: false; status: 400 | 404 | 409 | 503; error: string };

export async function reconcileCheckoutSession(
  service: ServiceClient,
  session: Stripe.Checkout.Session,
  customerId?: string,
): Promise<ReconciliationResult> {
  const result = await confirmPaidBooking(service, session, customerId);
  // A 503 is retried (the webhook reports it if it lasts). A customer's 404 can
  // simply be someone else's checkout.
  if (!result.ok && result.status !== 503 && !(customerId && result.status === 404)) {
    await reportUnconfirmedPayment(service, session, result.error);
  }
  return result;
}

async function confirmPaidBooking(
  service: ServiceClient,
  session: Stripe.Checkout.Session,
  customerId?: string,
): Promise<ReconciliationResult> {
  const bookingId = session.metadata?.booking_id?.trim();
  const bookingCode = session.metadata?.booking_code?.trim();
  if ((!bookingId && !bookingCode) || (session.metadata?.booking_code !== undefined && !bookingCode) ||
      session.mode !== 'payment' || session.currency !== 'usd' || session.amount_total == null) {
    console.error('Checkout is missing valid booking payment details:', session.id);
    return { ok: false, status: 400, error: 'Missing booking payment details.' };
  }

  async function loadBooking() {
    const query = service.from('bookings')
      .select('id, code, status, payment_status, preferred_date, preferred_time_slot, total_amount, stripe_checkout_session_id, hold_expires_at');
    if (bookingId) query.eq('id', bookingId);
    else query.eq('code', bookingCode);
    if (customerId) query.eq('customer_id', customerId);
    return query.maybeSingle();
  }

  const { data: booking, error } = await loadBooking();
  if (error || !booking) {
    console.error('Could not find booking for checkout:', session.id, error ?? 'No matching booking.');
    return { ok: false, status: error || !customerId ? 503 : 404, error: 'Booking not found.' };
  }
  if ((bookingCode && booking.code !== bookingCode) ||
      Math.round(Number(booking.total_amount) * 100) !== session.amount_total) {
    console.error('Checkout booking code or amount does not match:', session.id);
    return { ok: false, status: 409, error: 'Checkout does not match the booking.' };
  }
  if (booking.stripe_checkout_session_id !== session.id) {
    // Strict rejection: the stored checkout session must be the one being
    // reconciled. A missing or stale link never confirms a booking.
    console.error('Checkout session link mismatch; rejecting:', session.id, booking.code, booking.stripe_checkout_session_id);
    return { ok: false, status: 409, error: 'Checkout session does not match the booking.' };
  }
  if (session.status === 'expired') {
    return { ok: false, status: 409, error: 'The checkout session has expired.' };
  }
  if (session.payment_status !== 'paid' || session.status !== 'complete') {
    return { ok: true, status: 'pending' };
  }
  const finalized = booking.payment_status === 'paid' && ['confirmed', 'completed'].includes(booking.status);
  if (finalized && booking.hold_expires_at == null) {
    return { ok: true, status: 'paid' };
  }
  if (!finalized && (!['pending', 'paid'].includes(booking.payment_status) ||
      !['pending', 'pending_payment'].includes(booking.status))) {
    console.error('Paid checkout requires manual booking review:', session.id, booking.status, booking.payment_status);
    return { ok: false, status: 409, error: 'Booking requires manual review.' };
  }

  const update = finalized ? { hold_expires_at: null } : {
    payment_status: 'paid',
    payment_mode: session.livemode ? 'stripe' : 'stripe_test',
    status: 'confirmed',
    hold_expires_at: null,
    accepted_date: booking.preferred_date,
    accepted_time_slot: booking.preferred_time_slot,
    stripe_checkout_session_id: session.id,
    stripe_payment_intent_id: typeof session.payment_intent === 'string'
      ? session.payment_intent : session.payment_intent?.id ?? null,
  };
  // Scope by the authoritative booking id/code (+customer and amount when the
  // caller passed a customer). Do not require the session id to already match:
  // a stale/missing link must not block confirmation; we set it below.
  const query = service.from('bookings').update(update)
    .eq('id', booking.id).eq('code', booking.code)
    .eq('total_amount', booking.total_amount).eq('payment_status', booking.payment_status)
    .in('status', finalized ? [booking.status] : ['pending', 'pending_payment']);
  if (finalized) query.eq('hold_expires_at', booking.hold_expires_at);
  if (customerId) query.eq('customer_id', customerId);
  const { data: updated, error: updateError } = await query.select('id').maybeSingle();
  if (updateError) {
    console.error('Could not confirm paid booking:', session.id, updateError);
    return { ok: false, status: 503, error: 'Could not confirm the paid booking.' };
  }
  if (updated) return { ok: true, status: 'paid' };

  const { data: current, error: reloadError } = await loadBooking();
  if (reloadError) {
    console.error('Could not verify concurrently updated booking:', session.id, reloadError);
    return { ok: false, status: 503, error: 'Could not confirm the paid booking.' };
  }
  if (current && current.code === booking.code &&
      Math.round(Number(current.total_amount) * 100) === session.amount_total && current.payment_status === 'paid' &&
      ['confirmed', 'completed'].includes(current.status) && current.hold_expires_at == null) {
    return { ok: true, status: 'paid' };
  }
  console.error('Paid checkout changed during reconciliation; manual review required:', session.id);
  return { ok: false, status: 409, error: 'Booking requires manual review.' };
}
