import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey, configuredWebhookSecret } from '@/lib/stripe-config';
import { syncAdminRefund } from '@/lib/lifemarket/admin-refunds';

export async function POST(request: NextRequest) {
  const key = configuredStripeKey();
  const secret = configuredWebhookSecret();
  const service = getServiceClient();
  if (!key || !secret || !service) {
    return NextResponse.json({ error: 'Stripe webhook is not configured.' }, { status: 503 });
  }
  const signature = request.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ error: 'Missing Stripe signature.' }, { status: 400 });
  let event: Stripe.Event;
  try {
    event = await new Stripe(key).webhooks.constructEventAsync(await request.text(), signature, secret);
  } catch {
    return NextResponse.json({ error: 'Invalid Stripe webhook signature.' }, { status: 400 });
  }
  if (event.type === 'refund.created' || event.type === 'refund.updated' || event.type === 'refund.failed') {
    const refund = event.data.object;
    if (!refund.metadata?.admin_refund_operation_id) return NextResponse.json({ received: true });
    if (event.livemode !== key.startsWith('sk_live_')) return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
    try {
      const stripe = new Stripe(key);
      const currentRefund = await stripe.refunds.retrieve(refund.id);
      await syncAdminRefund(stripe, service, currentRefund);
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error('Could not reconcile Stripe refund:', error);
      return NextResponse.json({ error: 'Could not reconcile Stripe refund.' }, { status: 503 });
    }
  }
  if (event.type !== 'checkout.session.completed' &&
      event.type !== 'checkout.session.async_payment_succeeded' &&
      event.type !== 'checkout.session.async_payment_failed' &&
      event.type !== 'checkout.session.expired') {
    return NextResponse.json({ received: true });
  }
  const session = event.data.object;
  if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
    const bookingId = session.metadata?.booking_id;
    if (!bookingId) return NextResponse.json({ error: 'Missing booking details.' }, { status: 400 });
    const { error: expireError } = await service.from('bookings').update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
    }).eq('id', bookingId).eq('stripe_checkout_session_id', session.id)
      .eq('status', 'pending').eq('payment_status', 'pending');
    if (expireError) {
      console.error('Could not release expired checkout:', session.id, expireError.message);
      return NextResponse.json({ error: 'Could not release expired checkout.' }, { status: 503 });
    }
    return NextResponse.json({ received: true });
  }
  if (session.payment_status !== 'paid') return NextResponse.json({ received: true });
  const bookingId = session.metadata?.booking_id;
  if (!bookingId || session.currency !== 'usd' || session.amount_total == null) {
    console.error('Paid checkout is missing valid booking metadata:', session.id);
    return NextResponse.json({ error: 'Missing booking payment details.' }, { status: 400 });
  }
  const { data: booking, error } = await service.from('bookings')
    .select('id, status, payment_status, payment_mode, preferred_date, preferred_time_slot, total_amount, stripe_checkout_session_id')
    .eq('id', bookingId).maybeSingle();
  if (error || !booking) {
    console.error('Could not find booking for paid checkout:', session.id, error?.message);
    return NextResponse.json({ error: 'Booking not found.' }, { status: 503 });
  }
  if (booking.stripe_checkout_session_id !== session.id ||
      Math.round(Number(booking.total_amount) * 100) !== session.amount_total) {
    console.error('Paid checkout does not match booking:', session.id);
    return NextResponse.json({ error: 'Checkout does not match the booking.' }, { status: 409 });
  }
  if (booking.payment_status === 'paid') return NextResponse.json({ received: true });
  if (booking.payment_status !== 'pending' || booking.status !== 'pending') {
    console.error('Paid checkout requires manual booking review:', session.id);
    return NextResponse.json({ error: 'Booking requires manual review.' }, { status: 409 });
  }
  const { data: updated, error: updateError } = await service.from('bookings').update({
    payment_status: 'paid',
    payment_mode: event.livemode ? 'stripe' : 'stripe_test',
    status: 'confirmed',
    accepted_date: booking.preferred_date,
    accepted_time_slot: booking.preferred_time_slot,
    stripe_payment_intent_id: typeof session.payment_intent === 'string'
      ? session.payment_intent : session.payment_intent?.id ?? null,
  }).eq('id', booking.id).eq('payment_status', 'pending').eq('status', 'pending').select('id').maybeSingle();
  if (updateError || !updated) {
    console.error('Could not confirm paid booking:', session.id, updateError?.message);
    return NextResponse.json({ error: 'Could not confirm the paid booking.' }, { status: 503 });
  }
  return NextResponse.json({ received: true });
}
