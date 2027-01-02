import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { calculateCheckoutAmounts, commissionTierKey, roundMoney } from '@/lib/payout';
import { getCommissionRates } from '@/lib/supabase/commission-rates';
import { getSupabaseEnvironment } from '@/lib/supabase/env';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey, configuredWebhookSecret } from '@/lib/stripe-config';
import { checkoutReadiness } from '@/lib/checkout-readiness';
import { developmentHoldCleanupEnabled, scheduleDevelopmentHoldCleanup } from '@/lib/booking-cron';
import { cleanupBookingHolds } from '@/lib/booking-holds';
import { losAngelesToday } from '@/lib/lifemarket/availability';
import {
  ALREADY_PAID_MESSAGE, HOLD_ENDED_MESSAGE, HOLD_LIMIT_MESSAGE, HOLD_RENEW_WINDOW_MS,
  limitedNetwork, NETWORK_LIMIT_MESSAGE, PAYMENT_PROCESSING_MESSAGE, renewExpiredHold,
} from '@/lib/booking-limits';

export async function GET() {
  return NextResponse.json(checkoutReadiness());
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid checkout request.' }, { status: 400 });
  }
  const key = configuredStripeKey();
  if (!key) {
    const providerId = typeof body.providerId === 'string' ? body.providerId : '';
    const hours = typeof body.hours === 'number' ? body.hours : NaN;
    const hourlyRate = typeof body.hourlyRate === 'number' ? body.hourlyRate : NaN;
    const addOns = body.addOns;
    if (!providerId || !Number.isFinite(hours) || hours < 1 || hours > 24 ||
        !Number.isFinite(hourlyRate) || hourlyRate <= 0 || !Array.isArray(addOns) ||
        addOns.length > 20 || !addOns.every((item) => item && typeof item.id === 'string' &&
          typeof item.label === 'string' && typeof item.price === 'number' &&
          Number.isFinite(item.price) && item.price >= 0) ||
        new Set(addOns.map((item) => item.id)).size !== addOns.length) {
      return NextResponse.json({ error: 'Invalid booking pricing details.' }, { status: 400 });
    }
    let provider: { hourly_rate: number; loyalty_tier: string } | null = null;
    if (!providerId.startsWith('sample-')) {
      const environment = getSupabaseEnvironment();
      if (!environment) return NextResponse.json({ error: 'Pro pricing is unavailable.' }, { status: 503 });
      const client = createClient(environment.url, environment.anonKey, { auth: { persistSession: false } });
      const result = await client.from('pros_public').select('hourly_rate, loyalty_tier')
        .eq('id', providerId).eq('status', 'approved').maybeSingle();
      if (result.error || !result.data) return NextResponse.json({ error: 'Could not load Pro pricing.' }, { status: 503 });
      provider = result.data;
    }
    try {
      const tier = commissionTierKey(provider?.loyalty_tier ?? (typeof body.tier === 'string' ? body.tier : '')) ?? 'Bronze';
      const labor = roundMoney(Number(provider?.hourly_rate ?? hourlyRate) * hours);
      const addonsTotal = roundMoney(addOns.reduce((sum, item) => sum + item.price, 0));
      const amounts = calculateCheckoutAmounts(labor, addonsTotal, tier, await getCommissionRates());
      return NextResponse.json({ mode: 'preview', tier, labor, addonsTotal, ...amounts });
    } catch (error) {
      console.error('Could not load checkout commission rates:', error);
      return NextResponse.json({ error: 'Commission rates are unavailable. Please try again later.' }, { status: 503 });
    }
  }
  const service = getServiceClient();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/$/, '');
  const readiness = checkoutReadiness();
  if (!service || !configuredWebhookSecret() || !appUrl || !readiness.ready) {
    return NextResponse.json({ error: readiness.error ?? 'Checkout is not configured.' }, { status: 503 });
  }
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in before starting checkout.' }, { status: 401 });
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 });
  const bookingId = typeof body.bookingId === 'string' ? body.bookingId : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) {
    return NextResponse.json({ error: 'Invalid booking ID.' }, { status: 400 });
  }
  const { data: booking, error } = await service.from('bookings')
    .select('id, code, created_at, customer_id, provider_id, provider_name, status, payment_status, payment_mode, total_amount, selected_package, preferred_date, alternate_date, stripe_checkout_session_id, hold_expires_at, checkout_parameters, hold_expiration_processing')
    .eq('id', bookingId).eq('customer_id', auth.user.id).maybeSingle();
  if (error) {
    console.error('Could not load checkout booking:', error.message);
    return NextResponse.json({ error: 'Could not verify the booking.' }, { status: 503 });
  }
  const conflict = (message: string) => NextResponse.json({ error: message }, { status: 409 });
  const unavailable = () => conflict('The booking is unavailable or its hold has expired.');
  // `holdEnded` tells the site to drop its copy of the hold.
  const holdEnded = () => NextResponse.json({ error: HOLD_ENDED_MESSAGE, holdEnded: true }, { status: 409 });
  if (!booking || booking.payment_mode !== 'stripe') return unavailable();
  if (booking.payment_status === 'paid') return conflict(ALREADY_PAID_MESSAGE);
  if (booking.payment_status !== 'pending') return unavailable();
  const holdOver = Date.parse(booking.hold_expires_at ?? '') <= Date.now();
  const cancelledHold = booking.status === 'cancelled' && holdOver;
  if (!cancelledHold && !['pending', 'pending_payment'].includes(booking.status)) return unavailable();
  const stripe = new Stripe(key);
  let existing: Stripe.Checkout.Session | null = null;
  if (booking.stripe_checkout_session_id) {
    try {
      existing = await stripe.checkout.sessions.retrieve(booking.stripe_checkout_session_id);
    } catch (error) {
      console.error('Could not retrieve Stripe checkout:', error);
      return NextResponse.json({ error: 'Could not resume Stripe checkout.' }, { status: 502 });
    }
  }
  // Stripe can know about a payment before our records do: never ask to book again then.
  if (existing?.status === 'complete') return conflict(PAYMENT_PROCESSING_MESSAGE);
  if (cancelledHold) return holdEnded();
  if (booking.status === 'pending_payment' && holdOver) {
    // The customer's own abandoned hold: renew it at the price they already accepted.
    const today = losAngelesToday();
    if (!(Date.now() - Date.parse(booking.created_at) < HOLD_RENEW_WINDOW_MS) ||
        (existing && existing.status !== 'open') ||
        !(booking.preferred_date > today) || (booking.alternate_date && booking.alternate_date <= today)) {
      return holdEnded();
    }
    const { data: pro, error: proError } = await service.from('pros_public')
      .select('id').eq('id', booking.provider_id).eq('status', 'approved').maybeSingle();
    if (proError) {
      console.error('Could not check the Pro before renewing a hold:', proError.message);
      return NextResponse.json({ error: 'Could not verify the booking.' }, { status: 503 });
    }
    if (!pro) return holdEnded();
    const network = await limitedNetwork(service, request.headers, auth.user.id);
    const renewed = await renewExpiredHold(service, booking, auth.user.id, network);
    if (renewed === 'limit') return NextResponse.json({ error: HOLD_LIMIT_MESSAGE }, { status: 429 });
    if (renewed === 'network-limit') return NextResponse.json({ error: NETWORK_LIMIT_MESSAGE }, { status: 429 });
    if (renewed === 'gone') return holdEnded();
    if (renewed === 'failed') return NextResponse.json({ error: 'Could not refresh the expired hold. Please retry.' }, { status: 503 });
    booking.hold_expires_at = renewed.holdExpiresAt;
    if (developmentHoldCleanupEnabled(key)) {
      scheduleDevelopmentHoldCleanup(booking.id, renewed.holdExpiresAt, () =>
        cleanupBookingHolds(service, new Stripe(key), booking.id));
    }
  } else if (booking.hold_expiration_processing || (booking.status === 'pending_payment' && !booking.hold_expires_at)) {
    return unavailable();
  }
  if (existing) {
    if (existing.status === 'open' && existing.url && existing.metadata?.booking_id === booking.id) {
      return NextResponse.json({ mode: 'stripe', url: existing.url });
    }
    return conflict('This checkout session is no longer open.');
  }
  if (booking.status !== 'pending_payment') {
    return NextResponse.json({ error: 'This older booking needs support before checkout.' }, { status: 409 });
  }
  const total = Number(booking.total_amount);
  const hours = Number(booking.selected_package?.hours);
  if (!Number.isFinite(total) || total < 0.5 || !Number.isFinite(hours) || hours < 1 || hours > 24) {
    return NextResponse.json({ error: 'Invalid saved booking price.' }, { status: 409 });
  }
  let params = booking.checkout_parameters as Stripe.Checkout.SessionCreateParams | null;
  if (!params) {
    const proposed: Stripe.Checkout.SessionCreateParams = {
      mode: 'payment',
      line_items: [{ quantity: 1, price_data: {
        currency: 'usd', unit_amount: Math.round(total * 100),
        product_data: { name: `${booking.provider_name} — ${hours} hour service` },
      } }],
      metadata: { booking_id: booking.id, booking_code: booking.code },
      success_url: `${appUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/?checkout=cancelled`,
    };
    const { data: claimed, error: claimError } = await service.from('bookings').update({
      checkout_parameters: proposed, checkout_started_at: new Date().toISOString(),
    }).eq('id', booking.id).eq('status', 'pending_payment').eq('payment_status', 'pending')
      .eq('hold_expiration_processing', false).is('checkout_parameters', null)
      .gt('hold_expires_at', new Date().toISOString()).select('checkout_parameters').maybeSingle();
    if (claimError) {
      console.error('Could not claim checkout:', claimError.message);
      return NextResponse.json({ error: 'Could not start checkout.' }, { status: 503 });
    }
    if (!claimed) return NextResponse.json({ error: 'The booking is being processed. Please retry.' }, { status: 409 });
    params = claimed.checkout_parameters as Stripe.Checkout.SessionCreateParams;
  }
  try {
    const session = await stripe.checkout.sessions.create(params, { idempotencyKey: `booking-checkout-${booking.id}` });
    if (!session.url || session.status !== 'open') return NextResponse.json({ error: 'Stripe checkout is not open.' }, { status: 409 });
    const { data: saved, error: saveError } = await service.from('bookings')
      .update({ stripe_checkout_session_id: session.id }).eq('id', booking.id)
      .eq('status', 'pending_payment').eq('payment_status', 'pending')
      .eq('hold_expiration_processing', false).gt('hold_expires_at', new Date().toISOString()).select('id').maybeSingle();
    if (saveError || !saved) {
      if (saveError) console.error('Could not link Stripe checkout:', saveError.message);
      return NextResponse.json({ error: 'The hold expired or checkout could not be saved.' }, { status: saveError ? 503 : 409 });
    }
    return NextResponse.json({ mode: 'stripe', url: session.url });
  } catch (error) {
    console.error('Could not create Stripe checkout:', error);
    return NextResponse.json({ error: 'Could not start Stripe checkout. Please retry.' }, { status: 502 });
  }
}
