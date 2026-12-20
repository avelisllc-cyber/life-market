import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe';
import { calculateCheckoutAmounts, commissionTierKey, roundMoney } from '@/lib/payout';
import { CATEGORY_ADD_ONS, normalizeCategory } from '@/lib/lifemarket/add-ons';
import { getCommissionRates } from '@/lib/supabase/commission-rates';
import { getSupabaseEnvironment } from '@/lib/supabase/env';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey, configuredWebhookSecret } from '@/lib/stripe-config';
import { LEGAL_VERSION } from '@/lib/lifemarket/legal';
import { developmentHoldCleanupEnabled, scheduleDevelopmentHoldCleanup } from '@/lib/booking-cron';
import { cleanupBookingHolds } from '@/lib/booking-holds';
import { checkoutReadiness } from '@/lib/checkout-readiness';

export async function POST(request: NextRequest) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body');
    body = parsed as Record<string, unknown>;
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
  let provider: { hourly_rate: number; loyalty_tier: string; category: string; full_name: string; custom_addons: unknown; cslb_license_number: string | null } | null = null;
  if (!providerId.startsWith('sample-')) {
    if (!environment) return NextResponse.json({ error: 'Pro pricing is unavailable.' }, { status: 503 });
    const client = createClient(environment.url, environment.anonKey, { auth: { persistSession: false } });
    const result = await client.from('pros')
      .select('hourly_rate, loyalty_tier, category, full_name, custom_addons, cslb_license_number')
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

  if (!key) return NextResponse.json({ error: 'Stripe checkout is not configured.' }, { status: 503 });
  if (!provider) {
    return NextResponse.json({ error: 'Sample Pros are available in preview mode only.' }, { status: 400 });
  }
  const service = getServiceClient();
  const readiness = checkoutReadiness();
  if (!service || !configuredWebhookSecret() || !process.env.NEXT_PUBLIC_APP_URL?.trim() || !readiness.ready) {
    return NextResponse.json({ error: readiness.error ?? 'Booking service is unavailable.' }, { status: 503 });
  }
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in before starting Stripe checkout.' }, { status: 401 });
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 });

  const code = typeof body.bookingCode === 'string' ? body.bookingCode : '';
  if (!/^LM-[a-zA-Z0-9-]{1,100}$/.test(code)) {
    return NextResponse.json({ error: 'Invalid booking reference.' }, { status: 400 });
  }
  const details = body.booking;
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    return NextResponse.json({ error: 'Booking details are required.' }, { status: 400 });
  }
  const input = details as Record<string, unknown>;
  const date = typeof input.date === 'string' ? input.date : '';
  const slot = typeof input.timeSlot === 'string' ? input.timeSlot : '';
  const alternateDate = typeof input.alternateDate === 'string' ? input.alternateDate : '';
  const alternateSlot = typeof input.alternateTimeSlot === 'string' ? input.alternateTimeSlot : '';
  const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit ? value.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !['morning', 'afternoon', 'evening'].includes(slot) ||
      (alternateDate && (!/^\d{4}-\d{2}-\d{2}$/.test(alternateDate) || !['morning', 'afternoon', 'evening'].includes(alternateSlot))) ||
      input.legalAcknowledged !== true || Number(input.totalAmount) !== amounts.totalAmount) {
    return NextResponse.json({ error: 'Invalid booking details or changed price.' }, { status: 400 });
  }
  const { data: existingBooking, error: bookingError } = await service.from('bookings')
    .select('id, code, customer_id, provider_id, status, payment_status, payment_mode, selected_package, add_ons, total_amount, applied_commission_rate, preferred_date, preferred_time_slot, alternate_date, alternate_time_slot, customer_name, customer_email, customer_address, customer_city, customer_zip, saved_address_id, stripe_checkout_session_id, hold_expires_at')
    .eq('code', code).eq('customer_id', auth.user.id).maybeSingle();
  if (bookingError) {
    console.error('Could not look up checkout booking:', bookingError);
    if ((bookingError.code === '42703' || bookingError.code === 'PGRST204') &&
        bookingError.message.includes('hold_expires_at')) {
      return NextResponse.json({
        error: 'Booking hold schema is missing. Apply the pending Phase Q and Phase R Supabase migrations in order.',
      }, { status: 503 });
    }
    return NextResponse.json({ error: 'Could not verify the booking. Please retry.' }, { status: 503 });
  }
  if (existingBooking && (existingBooking.provider_id !== providerId ||
      existingBooking.status !== 'pending_payment' || existingBooking.payment_status !== 'pending' || existingBooking.payment_mode !== 'stripe' ||
      !existingBooking.hold_expires_at || Date.parse(existingBooking.hold_expires_at) <= Date.now() ||
      existingBooking.preferred_date !== date || existingBooking.preferred_time_slot !== slot ||
      (existingBooking.alternate_date ?? '') !== alternateDate || (existingBooking.alternate_time_slot ?? '') !== alternateSlot ||
      (existingBooking.customer_name ?? '') !== text(input.customerName, 120) ||
      (existingBooking.customer_email ?? '') !== text(input.customerEmail, 254) ||
      (existingBooking.customer_address ?? '') !== text(input.customerAddress, 120) ||
      (existingBooking.customer_city ?? '') !== text(input.customerCity, 80) ||
      (existingBooking.customer_zip ?? '') !== text(input.customerZip, 5) ||
      (existingBooking.saved_address_id ?? '') !== text(input.savedAddressId, 120))) {
    return NextResponse.json({ error: 'The pending booking is not available for checkout.' }, { status: 409 });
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
    (existingBooking && (Number(existingBooking.selected_package?.hours) !== hours ||
    !Array.isArray(existingBooking.add_ons) || existingBooking.add_ons.length !== addOns.length ||
    addOns.some((item) => !existingBooking.add_ons.includes(item.label)) ||
    !existingBooking.preferred_date || !['morning', 'afternoon', 'evening'].includes(existingBooking.preferred_time_slot) ||
    Number(existingBooking.applied_commission_rate) !== amounts.commissionRate ||
    Math.abs(Number(existingBooking.total_amount) - amounts.totalAmount) > 0.001))) {
    return NextResponse.json({ error: 'The Pro’s price or commission changed. Refresh the quote before booking.' }, { status: 409 });
  }
  if (amounts.totalAmount < 0.5) return NextResponse.json({ error: 'The total is below the minimum charge.' }, { status: 400 });
  let booking = existingBooking;
  if (!booking) {
    const { data: booked, error: availabilityError } = await service.rpc('get_pro_booked_slots', {
      p_pro_id: providerId, p_from: date, p_to: date,
    });
    if (availabilityError) {
      console.error('Could not check checkout availability:', availabilityError.message);
      return NextResponse.json({ error: 'Could not check availability. Please retry.' }, { status: 503 });
    }
    if (booked?.some((item: { booked_date: string; time_slot: string }) => item.booked_date === date && item.time_slot === slot)) {
      return NextResponse.json({ error: 'That time slot was just booked. Please choose another.' }, { status: 409 });
    }
    const { data: created, error: createError } = await service.from('bookings').insert({
      code, customer_id: auth.user.id, provider_id: providerId, provider_name: provider.full_name,
      category: provider.category, selected_package: { hours }, add_ons: addOns.map((item) => item.label),
      total_amount: amounts.totalAmount, base_amount: labor, addons_amount: addonsTotal,
      platform_fee: amounts.commissionAmount, protection_fee: amounts.protectionFee,
      pro_payout: amounts.proPayoutAmount, applied_commission_rate: amounts.commissionRate,
      commission_amount: amounts.commissionAmount, pro_payout_amount: amounts.proPayoutAmount,
      payment_mode: 'stripe', payment_status: 'pending', status: 'pending_payment',
      service_date: date, preferred_date: date, preferred_time_slot: slot,
      alternate_date: alternateDate || null, alternate_time_slot: alternateSlot || null,
      customer_name: text(input.customerName, 120) || null, customer_email: text(input.customerEmail, 254) || null,
      customer_address: text(input.customerAddress, 120) || null, customer_city: text(input.customerCity, 80) || null,
      customer_zip: text(input.customerZip, 5) || null, saved_address_id: text(input.savedAddressId, 120) || null,
      cslb_notice_acknowledged: true, cslb_license_number: provider.cslb_license_number,
      requires_cslb: amounts.totalAmount >= 1000,
      legal_accepted_at: new Date().toISOString(), legal_version: LEGAL_VERSION,
      checklist_state: input.checklistState && typeof input.checklistState === 'object' ? input.checklistState : {},
    }).select('id, code, customer_id, provider_id, status, payment_status, payment_mode, selected_package, add_ons, total_amount, applied_commission_rate, preferred_date, preferred_time_slot, alternate_date, alternate_time_slot, customer_name, customer_email, customer_address, customer_city, customer_zip, saved_address_id, stripe_checkout_session_id, hold_expires_at').single();
    if (createError || !created) {
      if (createError?.code === '23505' || createError?.message.includes('pro_slot_taken') || createError?.message.includes('pro_slot_blocked')) {
        return NextResponse.json({ error: 'That time slot was just booked or is unavailable. Please choose another.' }, { status: 409 });
      }
      if (createError?.code === 'LM001') return NextResponse.json({ error: createError.message }, { status: 400 });
      console.error('Could not create checkout booking:', createError?.message);
      return NextResponse.json({ error: 'Could not create the booking. Please retry.' }, { status: 503 });
    }
    booking = created;
  }

  if (developmentHoldCleanupEnabled(key)) {
    scheduleDevelopmentHoldCleanup(booking.id, booking.hold_expires_at, () =>
      cleanupBookingHolds(service, new Stripe(key), booking.id));
  }
  return NextResponse.json({ bookingId: booking.id, holdExpiresAt: booking.hold_expires_at });
}
