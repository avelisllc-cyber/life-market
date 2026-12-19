import type { SupabaseClient } from '@supabase/supabase-js';

type NullableAmount = number | string | null;

export type AdminBookingRow = {
  id: string;
  code: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  provider_id: string | null;
  pro_id: string | null;
  provider_name: string | null;
  category: string | null;
  status: string | null;
  payment_status: string | null;
  service_date: string | null;
  preferred_date: string | null;
  preferred_time_slot: string | null;
  accepted_date: string | null;
  accepted_time_slot: string | null;
  total_amount: NullableAmount;
  platform_fee: NullableAmount;
  pro_payout: NullableAmount;
};

export type AdminDisputeRow = { id: string; dispute_status: string | null };
export type AdminCheckoutRow = {
  id: string;
  applied_commission_rate: NullableAmount;
  commission_amount: NullableAmount;
  pro_payout_amount: NullableAmount;
};
export type AdminPaymentRow = {
  id: string;
  stripe_payment_intent_id: string | null;
  payout_status: string | null;
  refunded_amount: NullableAmount;
};
export type AdminPendingRefund = {
  booking_id: string;
  action: 'full_refund' | 'partial_refund';
  amount_cents: number | null;
};

export type AdminProRow = {
  id: string;
  user_id: string | null;
  full_name: string | null;
  business_name: string | null;
};

export type AdminProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
};

export type AdminBooking = {
  id: string;
  code: string | null;
  customerId: string | null;
  customerName: string | null;
  customerEmail: string | null;
  customerAccountName: string | null;
  customerAccountEmail: string | null;
  providerId: string | null;
  providerUserId: string | null;
  providerName: string | null;
  providerBusiness: string | null;
  providerEmail: string | null;
  category: string | null;
  status: string | null;
  paymentStatus: string | null;
  disputeStatus: string | null;
  disputeAvailable: boolean;
  serviceDate: string | null;
  timeSlot: string | null;
  totalAmount: number | null;
  commissionRate: number | null;
  commissionAmount: number | null;
  payoutAmount: number | null;
  paymentDetailsAvailable: boolean;
  hasPaymentIntent: boolean;
  payoutStatus: string | null;
  refundedAmount: number | null;
  pendingRefund: AdminPendingRefund | null;
};

function text(value: string | null | undefined): string | null {
  return value?.trim() || null;
}

function amount(value: NullableAmount | undefined): number | null {
  if (value == null || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function mapAdminBookings(
  bookings: AdminBookingRow[],
  pros: AdminProRow[],
  profiles: AdminProfileRow[],
  disputes: AdminDisputeRow[],
  checkout: AdminCheckoutRow[],
  payments: AdminPaymentRow[] = [],
  pendingRefunds: AdminPendingRefund[] = [],
): AdminBooking[] {
  const proById = new Map(pros.map((pro) => [pro.id, pro]));
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const disputeById = new Map(disputes.map((row) => [row.id, row]));
  const checkoutById = new Map(checkout.map((row) => [row.id, row]));
  const paymentById = new Map(payments.map((row) => [row.id, row]));
  const pendingById = new Map(pendingRefunds.map((row) => [row.booking_id, row]));
  return bookings.map((booking) => {
    const providerId = text(booking.provider_id) ?? text(booking.pro_id);
    const pro = providerId ? proById.get(providerId) : undefined;
    const customer = booking.customer_id ? profileById.get(booking.customer_id) : undefined;
    const provider = pro?.user_id ? profileById.get(pro.user_id) : undefined;
    const dispute = disputeById.get(booking.id);
    const payment = checkoutById.get(booking.id);
    const paymentDetails = paymentById.get(booking.id);
    return {
      id: booking.id,
      code: text(booking.code),
      customerId: text(booking.customer_id),
      customerName: text(booking.customer_name) ?? text(customer?.full_name),
      customerEmail: text(booking.customer_email) ?? text(customer?.email),
      customerAccountName: text(customer?.full_name),
      customerAccountEmail: text(customer?.email),
      providerId,
      providerUserId: text(pro?.user_id),
      providerName: text(pro?.full_name) ?? text(provider?.full_name) ?? text(booking.provider_name),
      providerBusiness: text(pro?.business_name),
      providerEmail: text(provider?.email),
      category: text(booking.category),
      status: text(booking.status),
      paymentStatus: text(booking.payment_status),
      disputeStatus: text(dispute?.dispute_status),
      disputeAvailable: Boolean(dispute),
      serviceDate: text(booking.accepted_date) ?? text(booking.preferred_date) ?? text(booking.service_date),
      timeSlot: text(booking.accepted_time_slot) ?? text(booking.preferred_time_slot),
      totalAmount: amount(booking.total_amount),
      commissionRate: amount(payment?.applied_commission_rate),
      commissionAmount: amount(payment?.commission_amount) ?? amount(booking.platform_fee),
      payoutAmount: amount(payment?.pro_payout_amount) ?? amount(booking.pro_payout),
      paymentDetailsAvailable: Boolean(paymentDetails),
      hasPaymentIntent: Boolean(paymentDetails?.stripe_payment_intent_id),
      payoutStatus: text(paymentDetails?.payout_status),
      refundedAmount: amount(paymentDetails?.refunded_amount),
      pendingRefund: pendingById.get(booking.id) ?? null,
    };
  });
}

export async function loadAdminBookings(supabase: SupabaseClient): Promise<{
  bookings: AdminBooking[];
  notices: string[];
  error: string | null;
}> {
  const result = await supabase.from('bookings')
    .select('id, code, customer_id, customer_name, customer_email, provider_id, pro_id, provider_name, category, status, payment_status, service_date, preferred_date, preferred_time_slot, accepted_date, accepted_time_slot, total_amount, platform_fee, pro_payout')
    .order('created_at', { ascending: false })
    .limit(100);
  if (result.error) {
    return { bookings: [], notices: [], error: `Could not load bookings: ${result.error.message}` };
  }

  const rows: AdminBookingRow[] = result.data ?? [];
  const notices: string[] = [];
  const bookingIds = rows.map((row) => row.id);
  const providerIds = [...new Set(rows.flatMap((row) => {
    const id = row.provider_id || row.pro_id;
    return id ? [id] : [];
  }))];
  let pros: AdminProRow[] = [];
  let disputes: AdminDisputeRow[] = [];
  let checkout: AdminCheckoutRow[] = [];
  let payments: AdminPaymentRow[] = [];
  let pendingRefunds: AdminPendingRefund[] = [];

  if (bookingIds.length) {
    const [disputeResult, checkoutResult, paymentResult, pendingResult] = await Promise.all([
      supabase.from('bookings').select('id, dispute_status').in('id', bookingIds),
      supabase.from('bookings').select('id, applied_commission_rate, commission_amount, pro_payout_amount').in('id', bookingIds),
      supabase.from('bookings').select('id, stripe_payment_intent_id, payout_status, refunded_amount').in('id', bookingIds),
      supabase.from('admin_booking_refunds').select('booking_id, action, amount_cents').eq('state', 'pending').in('booking_id', bookingIds),
    ]);
    if (disputeResult.error) {
      notices.push(`Dispute statuses are unavailable: ${disputeResult.error.message}. Bookings are still available; apply admin_console_enhancement.sql if the column is missing.`);
    } else {
      disputes = disputeResult.data ?? [];
      if (disputes.length < bookingIds.length) notices.push('Some dispute statuses were not returned; check the records and admin access policies.');
    }
    if (checkoutResult.error) {
      notices.push(`Detailed checkout amounts are unavailable: ${checkoutResult.error.message}. Showing legacy commission and payout fields where available.`);
    } else {
      checkout = checkoutResult.data ?? [];
      if (checkout.length < bookingIds.length) notices.push('Some checkout details were not returned; showing legacy amounts where available.');
    }
    if (paymentResult.error) notices.push(`Payment actions are unavailable: ${paymentResult.error.message}. Apply phase_n_admin_booking_actions.sql.`);
    else {
      payments = paymentResult.data ?? [];
      if (payments.length < bookingIds.length) notices.push('Some payment action details were not available.');
    }
    if (pendingResult.error) {
      notices.push(`Pending refunds are unavailable: ${pendingResult.error.message}. Payment actions are disabled.`);
      payments = [];
    }
    else pendingRefunds = pendingResult.data ?? [];
  }

  if (providerIds.length) {
    const proResult = await supabase.from('pros').select('id, user_id, full_name, business_name').in('id', providerIds);
    if (proResult.error) {
      notices.push(`Could not load Pro details: ${proResult.error.message}`);
    } else {
      pros = proResult.data ?? [];
      if (pros.length < providerIds.length) notices.push('Some Pro records were not available; check the records and admin access policies.');
    }
  }

  const profileIds = [...new Set([
    ...rows.flatMap((row) => row.customer_id ? [row.customer_id] : []),
    ...pros.flatMap((pro) => pro.user_id ? [pro.user_id] : []),
  ])];
  let profiles: AdminProfileRow[] = [];
  if (profileIds.length) {
    const profileResult = await supabase.from('profiles').select('id, full_name, email').in('id', profileIds);
    if (profileResult.error) {
      notices.push(`Could not load account details: ${profileResult.error.message}`);
    } else {
      profiles = profileResult.data ?? [];
      if (profiles.length < profileIds.length) notices.push('Some account profiles were not available; check the records and admin access policies.');
    }
  }

  return { bookings: mapAdminBookings(rows, pros, profiles, disputes, checkout, payments, pendingRefunds), notices, error: null };
}
