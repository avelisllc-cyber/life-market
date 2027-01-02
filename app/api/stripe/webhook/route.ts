import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey, configuredWebhookSecret } from '@/lib/stripe-config';
import { syncAdminRefund } from '@/lib/lifemarket/admin-refunds';
import { syncCancellationRefund } from '@/lib/cancellation-refunds';
import { reconcileCheckoutSession } from '@/lib/checkout-reconciliation';
import { sendPaymentConfirmationEmails } from '@/lib/lifemarket/payment-emails';
import { reportUnconfirmedPayment } from '@/lib/admin-alerts';
import { syncReturnedMoney } from '@/lib/returned-payments';

export async function POST(request: NextRequest) {
  const key = configuredStripeKey();
  const secret = configuredWebhookSecret();
  const service = getServiceClient();
  if (!key || !secret || !service) {
    console.error('Stripe webhook configuration is missing or invalid:', [
      ...(!key ? ['STRIPE_SECRET_KEY'] : []),
      ...(!secret ? ['STRIPE_WEBHOOK_SECRET'] : []),
      ...(!service ? ['SUPABASE_SERVICE_ROLE_KEY or Supabase URL/anon key'] : []),
    ].join(', '));
    return NextResponse.json({ error: 'Stripe webhook is not configured.' }, { status: 503 });
  }
  const signature = request.headers.get('stripe-signature');
  if (!signature) {
    console.error('Stripe webhook signature is missing.');
    return NextResponse.json({ error: 'Missing Stripe signature.' }, { status: 400 });
  }
  let event: Stripe.Event;
  try {
    event = await new Stripe(key).webhooks.constructEventAsync(await request.text(), signature, secret);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const reason = /timestamp/i.test(message) ? 'invalid or expired timestamp'
      : /no signatures|expected signature/i.test(message) ? 'signature mismatch'
        : 'verification failed';
    console.error('Stripe webhook signature verification failed:', reason);
    return NextResponse.json({ error: 'Invalid Stripe webhook signature.' }, { status: 400 });
  }
  if (event.type === 'charge.refunded') {
    const charge = event.data.object;
    if (event.livemode !== key.startsWith('sk_live_') || charge.livemode !== event.livemode) {
      return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
    }
    try {
      const stripe = new Stripe(key);
      for await (const refund of stripe.refunds.list({ charge: charge.id, limit: 100 })) {
        if (refund.metadata?.admin_refund_operation_id) await syncAdminRefund(stripe, service, refund);
      }
      await syncReturnedMoney(stripe, service, charge.id, 'refund');
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error('Could not reconcile Stripe charge refunds:', error);
      return NextResponse.json({ error: 'Could not reconcile Stripe charge refunds.' }, { status: 503 });
    }
  }
  if (event.type === 'refund.created' || event.type === 'refund.updated' || event.type === 'refund.failed') {
    const refund = event.data.object;
    if (event.livemode !== key.startsWith('sk_live_')) return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
    try {
      const stripe = new Stripe(key);
      const currentRefund = await stripe.refunds.retrieve(refund.id);
      if (refund.metadata?.cancellation_booking_id) await syncCancellationRefund(service, currentRefund);
      else if (refund.metadata?.admin_refund_operation_id) await syncAdminRefund(stripe, service, currentRefund);
      const chargeId = typeof currentRefund.charge === 'string' ? currentRefund.charge : currentRefund.charge?.id;
      if (chargeId) await syncReturnedMoney(stripe, service, chargeId, null);
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error('Could not reconcile Stripe refund:', error);
      return NextResponse.json({ error: 'Could not reconcile Stripe refund.' }, { status: 503 });
    }
  }
  // Bank disputes (chargebacks).
  if (event.type === 'charge.dispute.created' || event.type === 'charge.dispute.updated' ||
      event.type === 'charge.dispute.closed') {
    const dispute = event.data.object;
    if (event.livemode !== key.startsWith('sk_live_')) {
      return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
    }
    try {
      const chargeId = typeof dispute.charge === 'string' ? dispute.charge : dispute.charge.id;
      await syncReturnedMoney(new Stripe(key), service, chargeId,
        event.type === 'charge.dispute.updated' ? null : 'dispute');
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error('Could not record the bank dispute:', dispute.id, error);
      return NextResponse.json({ error: 'Could not record the bank dispute.' }, { status: 503 });
    }
  }
  // Stripe Connect account status updates (onboarding / enabled states).
  if (event.type === 'account.updated') {
    const account = event.data.object as Stripe.Account;
    if (event.livemode !== key.startsWith('sk_live_')) {
      return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
    }
    try {
      const { error } = await service
        .from('pros')
        .update({
          stripe_account_id: account.id,
          charges_enabled: Boolean(account.charges_enabled),
          payouts_enabled: Boolean(account.payouts_enabled),
          details_submitted: Boolean(account.details_submitted),
          connect_status:
            account.payouts_enabled && account.charges_enabled
              ? 'connected'
              : 'pending',
          onboarding_complete_at:
            account.payouts_enabled && account.charges_enabled
              ? new Date().toISOString()
              : undefined,
        })
        .eq('stripe_account_id', account.id);
      if (error) {
        console.error('Could not update Stripe connect account status:', error.message);
        return NextResponse.json({ error: 'Could not update connect account.' }, { status: 503 });
      }
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error('Could not sync Stripe account:', error);
      return NextResponse.json({ error: 'Could not sync Stripe account.' }, { status: 503 });
    }
  }

  // Bank payout results. Transfers are recorded by the payout release itself, so
  // transfer events must not change the ledger.
  if (event.type === 'payout.paid' || event.type === 'payout.failed') {
    if (event.livemode !== key.startsWith('sk_live_')) {
      return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
    }
    try {
      const { error: settleError } = await service.from('provider_payouts').update({
        status: event.type === 'payout.paid' ? 'settled' : 'on_hold',
        updated_at: new Date().toISOString(),
      }).eq('stripe_payout_id', event.data.object.id).in('status', ['pending_clearance', 'available', 'paid_out']);
      if (settleError) {
        console.error('Could not settle payout from Stripe event:', settleError.message);
        return NextResponse.json({ error: 'Could not settle payout.' }, { status: 503 });
      }
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error('Could not settle payout from Stripe event:', error);
      return NextResponse.json({ error: 'Could not settle payout.' }, { status: 503 });
    }
  }
  if (event.type !== 'checkout.session.completed' &&
      event.type !== 'checkout.session.async_payment_succeeded' &&
      event.type !== 'checkout.session.async_payment_failed' &&
      event.type !== 'checkout.session.expired') {
    return NextResponse.json({ received: true });
  }
  const session = event.data.object;
  if (event.livemode !== key.startsWith('sk_live_') || session.livemode !== event.livemode) {
    console.error('Stripe webhook checkout environment mismatch:', session.id);
    return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
  }
  if (event.type === 'checkout.session.expired' || event.type === 'checkout.session.async_payment_failed') {
    const bookingId = session.metadata?.booking_id?.trim();
    const bookingCode = session.metadata?.booking_code?.trim();
    if ((!bookingId && !bookingCode) || (session.metadata?.booking_code !== undefined && !bookingCode)) {
      console.error('Expired checkout is missing valid booking metadata:', session.id);
      return NextResponse.json({ error: 'Missing booking details.' }, { status: 400 });
    }
    const query = service.from('bookings').update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
    }).eq('stripe_checkout_session_id', session.id)
      .in('status', ['pending', 'pending_payment']).eq('payment_status', 'pending');
    if (bookingId) query.eq('id', bookingId);
    if (bookingCode) query.eq('code', bookingCode);
    const { data: expired, error: expireError } = await query.select('id').maybeSingle();
    if (expireError) {
      console.error('Could not release expired checkout:', session.id, expireError);
      return NextResponse.json({ error: 'Could not release expired checkout.' }, { status: 503 });
    }
    if (!expired) console.warn('Expired checkout did not match a pending booking:', session.id);
    return NextResponse.json({ received: true });
  }
  if (session.payment_status !== 'paid') return NextResponse.json({ received: true });
  const result = await reconcileCheckoutSession(service, session);
  if (!result.ok) {
    // Still failing after an hour of retries: a person has to look.
    if (result.status === 503 && Date.now() / 1000 - event.created > 60 * 60) {
      await reportUnconfirmedPayment(service, session, result.error);
    }
    return NextResponse.json({ error: result.error }, { status: result.status });
  }

  const bookingId = session.metadata?.booking_id?.trim();
  if (bookingId) {
    await sendPaymentConfirmationEmails(service, bookingId).catch((error) => {
      console.error('Post-payment confirmation emails failed:', session.id, error instanceof Error ? error.message : error);
    });
  }
  return NextResponse.json({ received: true });
}
