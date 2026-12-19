import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import {
  calculatePayoutBreakdown,
  commissionTierKey,
  isValidCommissionRate,
  roundMoney,
} from '@/lib/payout';
import { getCommissionRates } from '@/lib/supabase/commission-rates';
import { loyaltyForProvider } from '@/lib/lifeMarket';

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export async function POST(request: NextRequest) {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    return NextResponse.json({
      mode: 'demo',
      status: 'pending',
      message: 'Local Demo Mode: no Stripe payment was authorized or captured.',
    });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 });
  }

  const paymentIntentId = body.paymentIntentId ?? body.payment_intent_id;
  if (!isNonEmptyString(paymentIntentId)) {
    return NextResponse.json(
      { error: 'A Stripe payment intent ID is required.' },
      { status: 400 }
    );
  }

  try {
    const stripe = new Stripe(secretKey);
    const pendingPayment = await stripe.paymentIntents.retrieve(paymentIntentId);
    const providerId = pendingPayment.metadata.provider_id;
    const laborAmount = Number(pendingPayment.metadata.labor_base);
    const addOnsAmount = Number(pendingPayment.metadata.addons_total);
    if (
      !isNonEmptyString(providerId) ||
      !Number.isFinite(laborAmount) ||
      laborAmount <= 0 ||
      !Number.isFinite(addOnsAmount) ||
      addOnsAmount < 0
    ) {
      return NextResponse.json(
        { error: 'The payment is missing valid server-calculated booking details.' },
        { status: 400 }
      );
    }

    const commissionTier = loyaltyForProvider(providerId).tier;
    // Prefer the rate locked in at checkout so payouts match what the customer was charged.
    const rates = await getCommissionRates();
    const tierKey = commissionTierKey(commissionTier);
    const rawLockedRate = pendingPayment.metadata.commission_rate;
    const lockedRate = rawLockedRate ? Number(rawLockedRate) : NaN;
    if (tierKey && isValidCommissionRate(lockedRate)) rates[tierKey] = lockedRate;
    const payout = calculatePayoutBreakdown(
      roundMoney(laborAmount),
      roundMoney(addOnsAmount),
      commissionTier,
      rates
    );
    const paymentIntent = await stripe.paymentIntents.capture(paymentIntentId);
    return NextResponse.json({
      mode: 'live',
      status: 'captured',
      paymentIntentId: paymentIntent.id,
      ...payout,
    });
  } catch (error) {
    console.error('Stripe capture-payment error:', error);
    const message =
      error instanceof Stripe.errors.StripeError
        ? error.message
        : 'Failed to capture the authorized Stripe payment.';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
