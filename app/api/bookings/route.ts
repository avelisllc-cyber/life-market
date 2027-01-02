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
import { losAngelesToday } from '@/lib/lifemarket/availability';
import { countUnpaidHolds, HOLD_LIMIT_MESSAGE, HOLD_RENEW_WINDOW_MS, MAX_ACTIVE_HOLDS, MAX_UNPAID_PER_DAY } from '@/lib/booking-limits';

function holdExpiredReleasable(
  booking: {
    provider_id: string;
    status: string;
    payment_status: string;
    payment_mode: string | null;
    preferred_date: string | null;
    preferred_time_slot: string | null;
    alternate_date: string | null;
    alternate_time_slot: string | null;
    customer_name: string | null;
    customer_email: string | null;
    customer_address: string | null;
    customer_city: string | null;
    customer_zip: string | null;
    saved_address_id: string | null;
    selected_package: unknown;
    add_ons: unknown;
    total_amount: number;
    applied_commission_rate: number;
  },
  providerId: string, date: string, slot: string,
  alternateDate: string, alternateSlot: string,
  input: Record<string, unknown>,
  amounts: { commissionRate: number; totalAmount: number; proPayoutAmount: number },
): boolean {
  // Only the customer's own abandoned pending_payment hold on this exact
  // Pro/date/slot/address/price is safe to extend/reuse; any other mismatch
  // (wrong provider, different slot, different customer data, changed price)
  // must still 409.
  if (booking.provider_id !== providerId) return false;
  if (booking.status !== 'pending_payment' || booking.payment_status !== 'pending' || booking.payment_mode !== 'stripe') return false;
  if (booking.preferred_date !== date || booking.preferred_time_slot !== slot) return false;
  if ((booking.alternate_date ?? '') !== alternateDate || (booking.alternate_time_slot ?? '') !== alternateSlot) return false;
  const text = (value: unknown, limit: number) => typeof value === 'string' && value.length <= limit ? value.trim() : '';
  const customerName = text(input.customerName, 120);
  const customerEmail = text(input.customerEmail, 254);
  const customerAddress = text(input.customerAddress, 120);
  const customerCity = text(input.customerCity, 80);
  const customerZip = text(input.customerZip, 5);
  const savedAddressId = text(input.savedAddressId, 120);
  if ((booking.customer_name ?? '') !== customerName) return false;
  if ((booking.customer_email ?? '') !== customerEmail) return false;
  if ((booking.customer_address ?? '') !== customerAddress) return false;
  if ((booking.customer_city ?? '') !== customerCity) return false;
  if ((booking.customer_zip ?? '') !== customerZip) return false;
  if ((booking.saved_address_id ?? '') !== savedAddressId) return false;
  const addOns = input.addOns;
  const bookingAddOns = Array.isArray(booking.add_ons) ? booking.add_ons as unknown[] : null;
  if (!Array.isArray(addOns) || addOns.length !== bookingAddOns?.length) return false;
  if (!bookingAddOns || addOns.some((item) => !bookingAddOns.includes((item as { label: string }).label))) return false;
  const hours = (booking.selected_package as { hours?: number } | null)?.hours;
  if (hours !== input.hours) return false;
  if (Number(booking.applied_commission_rate) !== amounts.commissionRate) return false;
  if (Math.abs(Number(booking.total_amount) - amounts.totalAmount) > 0.001) return false;
  return true;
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
    const result = await client.from('pros_public')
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
  const today = losAngelesToday();
  if (date <= today || (alternateDate && alternateDate <= today)) {
    return NextResponse.json({ error: 'Choose a booking date after today (Los Angeles time).' }, { status: 400 });
  }
  const { data: existingBooking, error: bookingError } = await service.from('bookings')
    .select('id, code, created_at, customer_id, provider_id, status, payment_status, payment_mode, selected_package, add_ons, total_amount, applied_commission_rate, preferred_date, preferred_time_slot, alternate_date, alternate_time_slot, customer_name, customer_email, customer_address, customer_city, customer_zip, saved_address_id, stripe_checkout_session_id, hold_expires_at')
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
  const existing = existingBooking;
  const holdExpired = !existing || !existing.hold_expires_at ||
    Number.isNaN(Date.parse(existing.hold_expires_at)) ||
    Date.parse(existing.hold_expires_at) <= Date.now();
  const releasable = holdExpired && !!existing &&
    Date.now() - Date.parse(existing.created_at) < HOLD_RENEW_WINDOW_MS &&
    holdExpiredReleasable(existing, providerId, date, slot, alternateDate, alternateSlot, input, amounts);
  const matchesPendingHold = !!existing && !holdExpired &&
    existing.provider_id === providerId &&
    existing.status === 'pending_payment' && existing.payment_status === 'pending' && existing.payment_mode === 'stripe' &&
    existing.preferred_date === date && existing.preferred_time_slot === slot &&
    (existing.alternate_date ?? '') === alternateDate && (existing.alternate_time_slot ?? '') === alternateSlot &&
    (existing.customer_name ?? '') === text(input.customerName, 120) &&
    (existing.customer_email ?? '') === text(input.customerEmail, 254) &&
    (existing.customer_address ?? '') === text(input.customerAddress, 120) &&
    (existing.customer_city ?? '') === text(input.customerCity, 80) &&
    (existing.customer_zip ?? '') === text(input.customerZip, 5) &&
    (existing.saved_address_id ?? '') === text(input.savedAddressId, 120);
  if (existing && !matchesPendingHold && !releasable) {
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
  const reused = matchesPendingHold || releasable;
  if (addOns.some((item) => !allowedAddOns.some((allowed) =>
    allowed.id === item.id && allowed.label === item.label && allowed.price === item.price)) ||
    (reused && existing && (Number(existing.selected_package?.hours) !== hours ||
    !Array.isArray(existing.add_ons) || existing.add_ons.length !== addOns.length ||
    addOns.some((item) => !existing.add_ons.includes(item.label)) ||
    !existing.preferred_date || !['morning', 'afternoon', 'evening'].includes(existing.preferred_time_slot) ||
    Number(existing.applied_commission_rate) !== amounts.commissionRate ||
    Math.abs(Number(existing.total_amount) - amounts.totalAmount) > 0.001))) {
    return NextResponse.json({ error: 'The Pro’s price or commission changed. Refresh the quote before booking.' }, { status: 409 });
  }
  if (amounts.totalAmount < 0.5) return NextResponse.json({ error: 'The total is below the minimum charge.' }, { status: 400 });
  let booking: typeof existing | null = null;
  if (existing) {
    if (matchesPendingHold) {
      booking = existing;
    } else if (releasable && existing) {
      // The payment hold expired but everything else (provider, slot, date,
      // customer, price) still matches: this is the customer's own abandoned
      // hold. Re-extend its hold so they can resume checkout on the same
      // booking instead of getting a spurious 409 or orphaning the slot.
      const before = await countUnpaidHolds(service, auth.user.id);
      if (!before) return NextResponse.json({ error: 'Could not check your unpaid bookings. Please retry.' }, { status: 503 });
      if (before.active >= MAX_ACTIVE_HOLDS) return NextResponse.json({ error: HOLD_LIMIT_MESSAGE }, { status: 429 });
      const newHold = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      const { data: refreshed, error: refreshError } = await service.from('bookings')
        .update({ hold_expires_at: newHold })
        .eq('id', existing.id)
        .eq('code', existing.code)
        .eq('customer_id', auth.user.id)
        .eq('provider_id', providerId)
        .eq('status', 'pending_payment')
        .eq('payment_status', 'pending')
        .select('id, hold_expires_at').maybeSingle();
      if (refreshError || !refreshed) {
        console.error('Could not re-extend expired booking hold:', refreshError?.message);
        return NextResponse.json({ error: 'Could not refresh the expired hold. Please retry.' }, { status: 503 });
      }
      // Count again now that the hold is written, so parallel requests cannot pass the limit.
      const after = await countUnpaidHolds(service, auth.user.id);
      if (after && after.active > MAX_ACTIVE_HOLDS) {
        const { error: undoError } = await service.from('bookings')
          .update({ hold_expires_at: existing.hold_expires_at })
          .eq('id', existing.id).eq('status', 'pending_payment').eq('payment_status', 'pending');
        if (undoError) console.error('Could not undo a booking hold over the limit:', undoError.message);
        return NextResponse.json({ error: HOLD_LIMIT_MESSAGE }, { status: 429 });
      }
      booking = { ...existing, hold_expires_at: refreshed.hold_expires_at };
    }
  }
  if (!booking) {
    const before = await countUnpaidHolds(service, auth.user.id);
    if (!before) return NextResponse.json({ error: 'Could not check your unpaid bookings. Please retry.' }, { status: 503 });
    if (before.active >= MAX_ACTIVE_HOLDS || before.daily >= MAX_UNPAID_PER_DAY) {
      return NextResponse.json({ error: HOLD_LIMIT_MESSAGE }, { status: 429 });
    }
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
      platform_fee: amounts.commissionAmount, customer_platform_fee: amounts.platformFee, protection_fee: amounts.protectionFee,
      pro_payout: amounts.proPayoutAmount, applied_commission_rate: amounts.commissionRate,
      commission_amount: amounts.commissionAmount, pro_payout_amount: amounts.proPayoutAmount,
      payment_mode: 'stripe', payment_status: 'pending', status: 'pending_payment', created_at: new Date().toISOString(),
      service_date: date, preferred_date: date, preferred_time_slot: slot,
      alternate_date: alternateDate || null, alternate_time_slot: alternateSlot || null,
      customer_name: text(input.customerName, 120) || null, customer_email: text(input.customerEmail, 254) || null,
      customer_address: text(input.customerAddress, 120) || null, customer_city: text(input.customerCity, 80) || null,
      customer_zip: text(input.customerZip, 5) || null, saved_address_id: text(input.savedAddressId, 120) || null,
      cslb_notice_acknowledged: true, cslb_license_number: provider.cslb_license_number,
      requires_cslb: amounts.totalAmount >= 1000,
      legal_accepted_at: new Date().toISOString(), legal_version: LEGAL_VERSION,
      checklist_state: input.checklistState && typeof input.checklistState === 'object' ? input.checklistState : {},
    }).select('id, code, created_at, customer_id, provider_id, status, payment_status, payment_mode, selected_package, add_ons, total_amount, applied_commission_rate, preferred_date, preferred_time_slot, alternate_date, alternate_time_slot, customer_name, customer_email, customer_address, customer_city, customer_zip, saved_address_id, stripe_checkout_session_id, hold_expires_at').single();
    if (createError || !created) {
      if (createError?.code === '23505' || createError?.message.includes('pro_slot_taken') || createError?.message.includes('pro_slot_blocked')) {
        return NextResponse.json({ error: 'That time slot was just booked or is unavailable. Please choose another.' }, { status: 409 });
      }
      if (createError?.code === 'LM001') return NextResponse.json({ error: createError.message }, { status: 400 });
      console.error('Could not create checkout booking:', createError?.message);
      return NextResponse.json({ error: 'Could not create the booking. Please retry.' }, { status: 503 });
    }
    // Count again now that the hold is written, so parallel requests cannot pass the limit.
    const after = await countUnpaidHolds(service, auth.user.id);
    if (after && (after.active > MAX_ACTIVE_HOLDS || after.daily > MAX_UNPAID_PER_DAY)) {
      const { error: undoError } = await service.from('bookings')
        .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
        .eq('id', created.id).eq('status', 'pending_payment').eq('payment_status', 'pending');
      if (undoError) console.error('Could not cancel a booking hold over the limit:', undoError.message);
      return NextResponse.json({ error: HOLD_LIMIT_MESSAGE }, { status: 429 });
    }
    booking = created;
  }

  if (developmentHoldCleanupEnabled(key)) {
    scheduleDevelopmentHoldCleanup(booking.id, booking.hold_expires_at, () =>
      cleanupBookingHolds(service, new Stripe(key), booking.id));
  }
  return NextResponse.json({ bookingId: booking.id, holdExpiresAt: booking.hold_expires_at });
}
