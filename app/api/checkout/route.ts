import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { calculateCheckoutAmounts, commissionTierKey, roundMoney } from '@/lib/payout';
import { CATEGORY_ADD_ONS, normalizeCategory } from '@/lib/lifemarket/add-ons';
import { getCommissionRates } from '@/lib/supabase/commission-rates';
import { getSupabaseEnvironment } from '@/lib/supabase/env';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey, configuredWebhookSecret } from '@/lib/stripe-config';

export async function GET() {
  const key = configuredStripeKey();
  if (!key) return NextResponse.json({ mode: 'preview', paymentEnvironment: 'preview', ready: true });
  const paymentEnvironment = key.startsWith('sk_live_') ? 'live' : 'test';
  if (!getServiceClient() || !configuredWebhookSecret() || !process.env.NEXT_PUBLIC_APP_URL) {
    return NextResponse.json({
      mode: 'stripe',
      paymentEnvironment,
      ready: false,
      error: 'Stripe checkout requires SUPABASE_SERVICE_ROLE_KEY, STRIPE_WEBHOOK_SECRET, and NEXT_PUBLIC_APP_URL.',
    });
  }
  return NextResponse.json({ mode: 'stripe', paymentEnvironment, ready: true });
}

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    body = await request.json() as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid checkout request.' }, { status: 400 });
  }
  const providerId = typeof body.providerId === 'string' ? body.providerId : '';
  const hours = typeof body.hours === 'number' ? body.hours : NaN;
  const hourlyRate = typeof body.hourlyRate === 'number' ? body.hourlyRate : NaN;
  const addOns = body.addOns;
  if (!providerId || !Number.isFinite(hours) || hours < 1 || hours > 24 ||
      !Number.isFinite(hourlyRate) || hourlyRate <= 0 ||
      !Array.isArray(addOns) || addOns.length > 20 ||
      !addOns.every((item) => item && typeof item.id === 'string' &&
        typeof item.label === 'string' && typeof item.price === 'number' &&
        Number.isFinite(item.price) && item.price >= 0) ||
      new Set(addOns.map((item) => item.id)).size !== addOns.length) {
    return NextResponse.json({ error: 'Invalid booking pricing details.' }, { status: 400 });
  }

  const key = configuredStripeKey();
  const environment = getSupabaseEnvironment();
  let provider: { hourly_rate: number; loyalty_tier: string; category: string; full_name: string; custom_addons: unknown } | null = null;
  if (!providerId.startsWith('sample-')) {
    if (!environment) return NextResponse.json({ error: 'Pro pricing is unavailable.' }, { status: 503 });
    const client = createClient(environment.url, environment.anonKey, { auth: { persistSession: false } });
    const result = await client.from('pros')
      .select('hourly_rate, loyalty_tier, category, full_name, custom_addons')
      .eq('id', providerId).eq('status', 'approved').maybeSingle();
    if (result.error || !result.data) {
      return NextResponse.json({ error: 'Could not load the approved Pro and pricing.' }, { status: 503 });
    }
    provider = result.data;
  }
  const tier = commissionTierKey(provider?.loyalty_tier ?? (typeof body.tier === 'string' ? body.tier : '')) ?? 'Bronze';
  let rates;
  try {
    rates = await getCommissionRates();
  } catch (error) {
    console.error('Could not load checkout commission rates:', error);
    return NextResponse.json({ error: 'Commission rates are unavailable. Please try again later.' }, { status: 503 });
  }
  const labor = roundMoney(Number(provider?.hourly_rate ?? hourlyRate) * hours);
  const addonsTotal = roundMoney(addOns.reduce((sum, item) => sum + item.price, 0));
  const amounts = calculateCheckoutAmounts(labor, addonsTotal, tier, rates);

  if (!key) {
    return NextResponse.json({ mode: 'preview', tier, labor, addonsTotal, ...amounts });
  }
  if (!provider) {
    return NextResponse.json({ error: 'Sample Pros are available in preview mode only.' }, { status: 400 });
  }
  const service = getServiceClient();
  if (!service || !configuredWebhookSecret()) {
    return NextResponse.json({ error: 'Stripe checkout requires the server Supabase service role key and webhook secret.' }, { status: 503 });
  }
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in before starting Stripe checkout.' }, { status: 401 });
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 });

  const code = typeof body.bookingCode === 'string' ? body.bookingCode : '';
  const { data: booking, error: bookingError } = await service.from('bookings')
    .select('id, code, customer_id, provider_id, status, payment_status, payment_mode, selected_package, add_ons, total_amount, applied_commission_rate, preferred_date, preferred_time_slot, stripe_checkout_session_id')
    .eq('code', code).eq('customer_id', auth.user.id).maybeSingle();
  if (bookingError || !booking || booking.provider_id !== providerId ||
      booking.status !== 'pending' || booking.payment_status !== 'pending' || booking.payment_mode !== 'stripe') {
    return NextResponse.json({ error: 'The pending booking is not available for checkout.' }, { status: 409 });
  }
  const stripe = new Stripe(key);
  if (booking.stripe_checkout_session_id) {
    try {
      const existing = await stripe.checkout.sessions.retrieve(booking.stripe_checkout_session_id);
      if (existing.status === 'open' && existing.url && existing.metadata?.booking_id === booking.id) {
        return NextResponse.json({ mode: 'stripe', url: existing.url });
      }
      return NextResponse.json({ error: 'This checkout session is no longer open. Contact support before trying again.' }, { status: 409 });
    } catch (error) {
      console.error('Could not retrieve Stripe checkout:', error);
      return NextResponse.json({ error: 'Could not resume Stripe checkout. Please retry.' }, { status: 502 });
    }
  }

  const catalog = CATEGORY_ADD_ONS[normalizeCategory(provider.category)];
  const custom = Array.isArray(provider.custom_addons) ? provider.custom_addons : [];
  const allowedAddOns = [
    ...catalog,
    ...custom.flatMap((item: unknown, index: number) => {
      if (!item || typeof item !== 'object') return [];
      const entry = item as Record<string, unknown>;
      if (typeof entry.label !== 'string' || typeof entry.price !== 'number' || !Number.isFinite(entry.price)) return [];
      return [{ id: `${providerId}-addon-${index}`, label: entry.label, price: entry.price }];
    }),
  ];
  if (addOns.some((item) => !allowedAddOns.some((allowed) =>
    allowed.id === item.id && allowed.label === item.label && allowed.price === item.price)) ||
    Number(booking.selected_package?.hours) !== hours ||
    !Array.isArray(booking.add_ons) || booking.add_ons.length !== addOns.length ||
    addOns.some((item) => !booking.add_ons.includes(item.label)) ||
    !booking.preferred_date || !['morning', 'afternoon', 'evening'].includes(booking.preferred_time_slot) ||
    Number(booking.applied_commission_rate) !== amounts.commissionRate ||
    Math.abs(Number(booking.total_amount) - amounts.totalAmount) > 0.001) {
    return NextResponse.json({ error: 'The Pro’s price or commission changed. Refresh the quote before booking.' }, { status: 409 });
  }
  if (amounts.totalAmount < 0.5) return NextResponse.json({ error: 'The total is below the minimum charge.' }, { status: 400 });
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '');
  if (!appUrl) return NextResponse.json({ error: 'Configure NEXT_PUBLIC_APP_URL before accepting payments.' }, { status: 503 });

  try {
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      customer_email: auth.user.email,
      line_items: [{ quantity: 1, price_data: {
        currency: 'usd', unit_amount: Math.round(amounts.totalAmount * 100),
        product_data: { name: `${provider.full_name} — ${hours} hour service` },
      } }],
      metadata: { booking_id: booking.id, booking_code: booking.code },
      success_url: `${appUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/?checkout=cancelled`,
    }, { idempotencyKey: `booking-checkout-${booking.id}` });
    if (!session.url) return NextResponse.json({ error: 'Stripe did not return a checkout URL.' }, { status: 502 });
    const { data: saved, error: saveError } = await service.from('bookings').update({
      applied_commission_rate: amounts.commissionRate,
      commission_amount: amounts.commissionAmount,
      pro_payout_amount: amounts.proPayoutAmount,
      pro_payout: amounts.proPayoutAmount,
      platform_fee: amounts.commissionAmount,
      protection_fee: amounts.protectionFee,
      stripe_checkout_session_id: session.id,
    }).eq('id', booking.id).eq('status', 'pending').eq('payment_status', 'pending').select('id').maybeSingle();
    if (saveError || !saved) {
      console.error('Could not link Stripe checkout to booking:', saveError?.message ?? 'Booking changed');
      try {
        await stripe.checkout.sessions.expire(session.id);
      } catch (expireError) {
        console.error('Could not expire unlinked Stripe checkout; manual reconciliation required:', session.id, expireError);
        return NextResponse.json({ error: 'Could not save or expire checkout. Contact support before retrying.' }, { status: 503 });
      }
      return NextResponse.json({ error: 'Could not save checkout details. Please retry.' }, { status: 503 });
    }
    return NextResponse.json({ mode: 'stripe', url: session.url });
  } catch (error) {
    console.error('Could not create Stripe checkout:', error);
    return NextResponse.json({ error: 'Could not start Stripe checkout. Please retry.' }, { status: 502 });
  }
}
