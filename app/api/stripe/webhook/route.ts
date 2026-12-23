import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey, configuredWebhookSecret } from '@/lib/stripe-config';
import { syncAdminRefund } from '@/lib/lifemarket/admin-refunds';
import { reconcileCheckoutSession } from '@/lib/checkout-reconciliation';
import { sendPaymentConfirmationEmails } from '@/lib/lifemarket/payment-emails';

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
      return NextResponse.json({ received: true });
    } catch (error) {
      console.error('Could not reconcile Stripe charge refunds:', error);
      return NextResponse.json({ error: 'Could not reconcile Stripe charge refunds.' }, { status: 503 });
    }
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

// Stripe transfers/payouts succeeding => settle the corresponding payout.
  const eventType = event.type as string;
  if (
    eventType === 'transfer.created' ||
    eventType === 'transfer.updated' ||
    eventType === 'transfer.paid' ||
    eventType === 'payout.paid' ||
    eventType === 'payout.updated' ||
    eventType === 'payout.failed'
  ) {
    if (event.livemode !== key.startsWith('sk_live_')) {
      return NextResponse.json({ error: 'Stripe environment mismatch.' }, { status: 400 });
    }
    try {
      const isTransfer = eventType.startsWith('transfer');
      const isPayout = eventType.startsWith('payout');
      const stripeId =
        (event.data.object as { id?: string } | undefined)?.id ?? null;
      const accountId =
        (event.data.object as { destination?: string; account?: string } | undefined)
          ?.destination ??
        (event.data.object as { account?: string } | undefined)?.account ??
        null;
      const isPaid = eventType === 'transfer.paid' || eventType === 'payout.paid';
      let query = service.from('provider_payouts').update({
        status: isPaid ? 'settled' : 'on_hold',
        updated_at: new Date().toISOString(),
      });
      if (stripeId && isTransfer) {
        query = query.eq('stripe_transfer_id', stripeId);
      } else if (stripeId && isPayout) {
        query = query.eq('stripe_payout_id', stripeId);
      } else if (accountId) {
        query = query.eq('stripe_account_id', accountId);
      } else {
        return NextResponse.json({ received: true });
      }
      query = query.in('status', ['pending_clearance', 'available']);
      const { data: settled, error: settleError } = await query.select('id');
      if (settleError) {
        console.error('Could not settle payout from Stripe event:', settleError.message);
        return NextResponse.json({ error: 'Could not settle payout.' }, { status: 503 });
      }
      if (!settled || settled.length === 0) {
        console.warn('Stripe event matched no provider payout:', event.type, stripeId, accountId);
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
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });

  const bookingId = session.metadata?.booking_id?.trim();
  if (bookingId) {
    await sendPaymentConfirmationEmails(service, bookingId).catch((error) => {
      console.error('Post-payment confirmation emails failed:', session.id, error instanceof Error ? error.message : error);
    });
  }
  return NextResponse.json({ received: true });
}
