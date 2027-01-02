import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { cleanupBookingHolds } from '@/lib/booking-holds';
import { syncCancellationRefund } from '@/lib/cancellation-refunds';
import { cancellationQuote, proShareOfFeeCents } from '@/lib/lifemarket/cancellation';
import { OPEN_DISPUTE_STATUSES } from '@/lib/lifemarket/disputes';
import { configuredStripeKey } from '@/lib/stripe-config';
import { getServiceClient } from '@/lib/supabase/service';

type Service = NonNullable<ReturnType<typeof getServiceClient>>;

const BOOKING_COLUMNS = 'id, customer_id, provider_id, status, payment_status, total_amount, pro_payout, refunded_amount, dispute_status, accepted_date, preferred_date, service_date, accepted_time_slot, preferred_time_slot, pro_completed_at, customer_completed_at, cancelled_by, cancellation_fee, stripe_checkout_session_id, stripe_payment_intent_id';

type BookingRow = {
  id: string;
  customer_id: string;
  provider_id: string;
  status: string;
  payment_status: string;
  total_amount: number | string;
  pro_payout: number | string | null;
  refunded_amount: number | string | null;
  dispute_status: string | null;
  accepted_date: string | null;
  preferred_date: string | null;
  service_date: string | null;
  accepted_time_slot: string | null;
  preferred_time_slot: string | null;
  pro_completed_at: string | null;
  customer_completed_at: string | null;
  cancelled_by: string | null;
  cancellation_fee: number | string | null;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
};

const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
const fail = (status: number, error: string, extra: Record<string, unknown> = {}) =>
  NextResponse.json({ error, ...extra }, { status });
const done = (userId: string, feeCents: number, refundCents: number) =>
  NextResponse.json({ ok: true, cancelled: true, cancelledBy: userId, feeCents, refundCents });

export async function POST(request: NextRequest) {
  const service = getServiceClient();
  if (!service) return fail(503, 'Booking service is unavailable.');

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body');
    body = parsed as Record<string, unknown>;
  } catch {
    return fail(400, 'Invalid request.');
  }
  const bookingId = typeof body.bookingId === 'string' ? body.bookingId : '';
  const role = body.role;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) {
    return fail(400, 'Invalid booking ID.');
  }
  if (role !== 'pro' && role !== 'customer') return fail(400, 'Invalid role.');

  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return fail(401, 'Sign in required.');
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return fail(401, 'Sign in required.');
  const userId = auth.user.id;

  const { data, error } = await service.from('bookings').select(BOOKING_COLUMNS).eq('id', bookingId).maybeSingle();
  if (error) {
    console.error('[cancel] could not load the booking:', bookingId, error.message);
    return fail(503, 'Could not load the booking. Please retry.');
  }
  if (!data) return fail(404, 'Booking not found.');
  const booking = data as BookingRow;

  // The assigned Pro is bookings.provider_id. bookings.pro_id is not filled.
  if (role === 'customer' && booking.customer_id !== userId) return fail(403, 'You cannot cancel this booking.');
  if (role === 'pro') {
    const { data: pro } = await service.from('pros').select('user_id').eq('id', booking.provider_id).maybeSingle();
    if (!pro || pro.user_id !== userId) return fail(403, 'You cannot cancel this booking.');
  }

  if (booking.status === 'cancelled') return resumeCancellation(service, booking);
  if (booking.payment_status === 'pending' || booking.payment_status === 'test_completed') {
    if (role !== 'customer') return fail(409, 'This booking has not been paid yet.');
    return cancelUnpaid(service, booking, userId);
  }
  return cancelPaid(service, booking, userId, role === 'pro', body.expectedRefundCents);
}

// Nothing was charged, so there is no fee and no refund.
async function cancelUnpaid(service: Service, booking: BookingRow, userId: string) {
  const cancellation = { status: 'cancelled', cancelled_at: new Date().toISOString(), cancelled_by: userId };

  if (booking.status === 'pending_payment') {
    const key = configuredStripeKey();
    if (!key) return fail(503, 'Stripe is not configured.');
    // End the payment hold now. The hold cleanup closes the Stripe checkout
    // first, so the customer cannot pay for a cancelled booking.
    const { error } = await service.from('bookings')
      .update({ hold_expires_at: new Date().toISOString(), hold_cleanup_attempted_at: null })
      .eq('id', booking.id).eq('status', 'pending_payment').eq('payment_status', 'pending');
    if (error) return fail(503, 'Could not cancel the booking. Please retry.');
    await cleanupBookingHolds(service, new Stripe(key), booking.id);
    const { data: cancelled, error: markError } = await service.from('bookings')
      .update({ cancelled_by: userId })
      .eq('id', booking.id).eq('status', 'cancelled').select('id').maybeSingle();
    if (markError || !cancelled) {
      return fail(409, 'A payment may still be processing. Refresh and try again in a few minutes.');
    }
    return done(userId, 0, 0);
  }

  if (!['pending', 'confirmed'].includes(booking.status) || booking.stripe_checkout_session_id) {
    return fail(409, 'This booking needs support before it can be cancelled.');
  }
  const { data: cancelled, error } = await service.from('bookings').update(cancellation)
    .eq('id', booking.id).eq('status', booking.status).eq('payment_status', booking.payment_status)
    .select('id').maybeSingle();
  if (error || !cancelled) return fail(409, 'The booking changed. Refresh and try again.');
  return done(userId, 0, 0);
}

async function cancelPaid(service: Service, booking: BookingRow, userId: string, byPro: boolean, expected: unknown) {
  if (booking.pro_completed_at || booking.customer_completed_at ||
      booking.status === 'pending_confirmation' || booking.status === 'completed') {
    return fail(409, 'Job completion was already confirmed. Open a dispute to report a problem.');
  }
  if (booking.payment_status !== 'paid' || !['pending', 'confirmed'].includes(booking.status) ||
      !booking.stripe_payment_intent_id || cents(booking.refunded_amount) !== 0) {
    return fail(409, 'This booking needs support before it can be cancelled.');
  }

  const quote = cancellationQuote({
    date: booking.accepted_date ?? booking.preferred_date ?? booking.service_date,
    slot: booking.accepted_time_slot ?? booking.preferred_time_slot,
    totalAmount: booking.total_amount,
    proPayout: booking.pro_payout,
  }, byPro);
  if (!quote) return fail(409, 'The appointment has started. Open a dispute to report a problem.');
  // The person confirmed a specific amount. Never refund a different one.
  if (expected !== quote.refundCents) {
    return fail(409, 'The refund amount changed. Review it and confirm again.', {
      code: 'QUOTE_CHANGED', feeCents: quote.feeCents, refundCents: quote.refundCents,
    });
  }

  const { data: disputes, error: disputeError } = await service.from('disputes').select('id')
    .eq('booking_id', booking.id).in('status', [...OPEN_DISPUTE_STATUSES]).limit(1);
  const { data: pendingRefunds, error: refundError } = await service.from('admin_booking_refunds').select('id')
    .eq('booking_id', booking.id).eq('state', 'pending').limit(1);
  if (disputeError || refundError) {
    console.error('[cancel] could not check the booking:', booking.id, disputeError?.message ?? refundError?.message);
    return fail(503, 'Could not check the booking. Please retry.');
  }
  if (disputes?.length || booking.dispute_status === 'opened') {
    return fail(409, 'This booking has an open dispute.');
  }
  if (pendingRefunds?.length) return fail(409, 'A refund is already being processed for this booking.');

  const key = configuredStripeKey();
  if (!key) return fail(503, 'Stripe is not configured; the booking was not cancelled.');
  const stripe = new Stripe(key);
  try {
    const intent = await stripe.paymentIntents.retrieve(booking.stripe_payment_intent_id, { expand: ['latest_charge'] });
    const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
    if (intent.livemode !== key.startsWith('sk_live_') || intent.currency !== 'usd' || intent.status !== 'succeeded' ||
        intent.amount_received !== cents(booking.total_amount) || !charge || charge.disputed || charge.amount_refunded > 0) {
      return fail(409, 'This payment needs support before the booking can be cancelled.');
    }
  } catch (error) {
    console.error('[cancel] could not verify the payment:', booking.id, error);
    return fail(502, 'Could not verify the payment. The booking was not cancelled.');
  }

  // Claim the cancellation before any money moves. It fails if the job was
  // confirmed or the booking changed since it was read.
  const { data: claimed, error: claimError } = await service.from('bookings')
    .update({
      status: 'cancelled', cancelled_at: new Date().toISOString(),
      cancelled_by: userId, cancellation_fee: quote.feeCents / 100,
    })
    .eq('id', booking.id).eq('status', booking.status).eq('payment_status', 'paid')
    .is('pro_completed_at', null).is('customer_completed_at', null)
    .select('id').maybeSingle();
  if (claimError) {
    console.error('[cancel] could not cancel:', booking.id, claimError.message);
    return fail(503, 'Could not cancel the booking. Please retry.');
  }
  if (!claimed) return fail(409, 'The booking changed. Refresh and try again.');

  if (byPro) await recordProCancellation(service, booking.provider_id);
  return refundCancelled(service, stripe, booking, userId, quote.feeCents);
}

// A cancelled booking whose refund did not go through can be tried again. The
// stored fee is used, so the amount cannot change.
async function resumeCancellation(service: Service, booking: BookingRow) {
  const feeCents = cents(booking.cancellation_fee);
  const refundCents = cents(booking.total_amount) - feeCents;
  if (!booking.cancelled_by || !booking.stripe_payment_intent_id ||
      !['paid', 'refunded'].includes(booking.payment_status)) {
    return fail(409, 'This booking is already cancelled.');
  }
  if (cents(booking.refunded_amount) >= refundCents) {
    await recordProShare(service, booking, feeCents);
    return done(booking.cancelled_by, feeCents, refundCents);
  }
  const key = configuredStripeKey();
  if (!key) return fail(503, 'Stripe is not configured; no refund was attempted.');
  return refundCancelled(service, new Stripe(key), booking, booking.cancelled_by, feeCents);
}

async function refundCancelled(
  service: Service, stripe: Stripe, booking: BookingRow, cancelledBy: string, feeCents: number,
) {
  const refundCents = cents(booking.total_amount) - feeCents;
  const retry = (status: number) => fail(status,
    'The booking is cancelled, but the refund could not be confirmed. Please retry the refund.',
    { cancelled: true, cancelledBy, feeCents });
  try {
    // Look at Stripe first, so a refund that was sent but not saved is not sent twice.
    const refunds: Stripe.Refund[] = [];
    for await (const item of stripe.refunds.list({ payment_intent: booking.stripe_payment_intent_id!, limit: 100 })) {
      refunds.push(item);
    }
    const isDead = (item: Stripe.Refund) => item.status === 'failed' || item.status === 'canceled';
    let refund = refunds.find((item) => item.metadata?.cancellation_booking_id === booking.id && !isDead(item));
    if (!refund) {
      if (refunds.some((item) => !isDead(item))) {
        console.error('[cancel] another refund exists; handle by hand:', booking.id);
        return retry(409);
      }
      refund = await stripe.refunds.create({
        payment_intent: booking.stripe_payment_intent_id!,
        amount: refundCents,
        metadata: { cancellation_booking_id: booking.id },
      }, { idempotencyKey: `cancel-refund-${booking.id}-${refunds.length}` });
    }
    await syncCancellationRefund(service, refund);
    if (isDead(refund)) return retry(502);
  } catch (error) {
    console.error('[cancel] refund needs attention:', booking.id, error);
    return retry(502);
  }
  await recordProShare(service, booking, feeCents);
  return done(cancelledBy, feeCents, refundCents);
}

// The Pro's share of a late fee is paid by hand. It is listed in the payout
// ledger as 'on_hold' (never sent automatically); set 'paid_out' once paid.
async function recordProShare(service: Service, booking: BookingRow, feeCents: number) {
  const totalCents = cents(booking.total_amount);
  const shareCents = proShareOfFeeCents(cents(booking.pro_payout), feeCents, totalCents);
  if (shareCents <= 0) return;
  const { error } = await service.from('provider_payouts').upsert({
    booking_id: booking.id,
    provider_id: booking.provider_id,
    customer_id: booking.customer_id,
    gross_amount_cents: feeCents,
    platform_fee_cents: feeCents - shareCents,
    net_amount_cents: shareCents,
    currency: 'usd',
    status: 'on_hold',
  }, { onConflict: 'booking_id', ignoreDuplicates: true });
  if (error) console.error('[cancel] could not record the Pro share:', booking.id, shareCents, error.message);
}

// Counts against the Pro's badge. Only cancellations by the Pro are counted.
async function recordProCancellation(service: Service, providerId: string) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: pro, error } = await service.from('pros').select('cancelled_jobs').eq('id', providerId).maybeSingle();
    if (error || !pro) break;
    const { data: saved, error: saveError } = await service.from('pros')
      .update({ cancelled_jobs: Number(pro.cancelled_jobs ?? 0) + 1 })
      .eq('id', providerId).eq('cancelled_jobs', pro.cancelled_jobs).select('id').maybeSingle();
    if (saveError) break;
    if (saved) return;
  }
  console.error('[cancel] could not count the Pro cancellation:', providerId);
}
