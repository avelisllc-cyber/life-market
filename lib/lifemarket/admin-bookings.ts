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
  reason: string | null;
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

export type AdminBookingOverview = {
  count: number;
  gross: number;
  refunds: number;
  net: number;
  commission: number;
  refundedCustomers: Array<{
    id: string;
    code: string | null;
    customerName: string | null;
    customerEmail: string | null;
    refundedAmount: number;
    fullRefund: boolean;
  }>;
};

type OverviewRow = {
  id: string;
  code: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_email: string | null;
  payment_status: string | null;
  total_amount: NullableAmount;
  refunded_amount: NullableAmount;
  commission_amount: NullableAmount;
  platform_fee: NullableAmount;
};

export type AdminBookingAction = 'full_refund' | 'partial_refund' | 'hold_payout' | 'release_payout';

export type ConfirmedPartialRefund = {
  refundAmountCents: number;
  refundedAmountCents: number;
  remainingAmountCents: number;
};

export function confirmedPartialRefund(
  booking: Pick<AdminBooking, 'totalAmount'>,
  result: { refundState?: string; refundAmountCents?: number; refundedAmountCents?: number; remainingAmountCents?: number },
  requestedCents: number | null,
): ConfirmedPartialRefund | null {
  const { refundAmountCents, refundedAmountCents, remainingAmountCents } = result;
  if (result.refundState !== 'succeeded' || booking.totalAmount === null ||
    typeof refundAmountCents !== 'number' || typeof refundedAmountCents !== 'number' || typeof remainingAmountCents !== 'number' ||
    !Number.isSafeInteger(refundAmountCents) || !Number.isSafeInteger(refundedAmountCents) || !Number.isSafeInteger(remainingAmountCents) ||
    refundAmountCents <= 0 || refundAmountCents !== requestedCents || refundedAmountCents < refundAmountCents || remainingAmountCents < 0 ||
    refundedAmountCents + remainingAmountCents !== Math.round(booking.totalAmount * 100)) return null;
  return { refundAmountCents, refundedAmountCents, remainingAmountCents };
}

export function applyConfirmedPartialRefund(booking: AdminBooking, confirmation: ConfirmedPartialRefund): AdminBooking {
  if (booking.refundedAmount !== null && Math.round(booking.refundedAmount * 100) >= confirmation.refundedAmountCents) return booking;
  return {
    ...booking,
    refundedAmount: confirmation.refundedAmountCents / 100,
    paymentStatus: confirmation.remainingAmountCents === 0 ? 'refunded' : booking.paymentStatus,
  };
}

export function isPartialRefundReconciled(booking: AdminBooking, confirmation: ConfirmedPartialRefund): boolean {
  const pending = booking.pendingRefund;
  return booking.refundedAmount !== null &&
    Math.round(booking.refundedAmount * 100) >= confirmation.refundedAmountCents &&
    !(pending?.action === 'partial_refund' && pending.amount_cents === confirmation.refundAmountCents);
}

export function isFullyRefunded(paymentStatus: unknown, totalAmount: unknown, refundedAmount: unknown): boolean {
  if (paymentStatus === 'refunded') return true;
  const numericAmount = (value: unknown) => {
    if (typeof value !== 'number' && (typeof value !== 'string' || !value.trim())) return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  };
  const total = numericAmount(totalAmount);
  const refunded = numericAmount(refundedAmount);
  return total !== null && refunded !== null && refunded >= total;
}

export function parseRefundAmountCents(value: string): number | null {
  const match = /^(\d+)(?:\.(\d{1,2}))?$/.exec(value.trim());
  if (!match) return null;
  const cents = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

export function remainingRefundCents(booking: Pick<AdminBooking, 'totalAmount' | 'refundedAmount'>): number | null {
  if (booking.totalAmount === null || booking.refundedAmount === null) return null;
  const total = Math.round(booking.totalAmount * 100);
  const refunded = Math.round(booking.refundedAmount * 100);
  if (!Number.isSafeInteger(total) || !Number.isSafeInteger(refunded) || total < 0 || refunded < 0) return null;
  return Math.max(0, total - refunded);
}

export function partialRefundAmountCents(value: string, remaining: number | null, pendingAmount?: number | null): number | null {
  const cents = parseRefundAmountCents(value);
  if (cents === null) return null;
  if (pendingAmount !== undefined) return cents === pendingAmount ? cents : null;
  return remaining !== null && cents < remaining ? cents : null;
}

export function adminBookingActionDisabledReason(
  booking: Pick<AdminBooking, 'paymentDetailsAvailable' | 'paymentStatus' | 'payoutStatus' | 'pendingRefund' | 'hasPaymentIntent' | 'totalAmount' | 'refundedAmount'>,
  action: AdminBookingAction,
  busy: boolean,
): string | null {
  if (busy) return 'Another action is in progress.';
  const isPayout = action === 'hold_payout' || action === 'release_payout';
  if (isPayout && isFullyRefunded(booking.paymentStatus, booking.totalAmount, booking.refundedAmount)) return 'Locked: fully refunded.';
  if (!booking.paymentDetailsAvailable) return 'Payment details are unavailable.';
  const isRefund = action === 'full_refund' || action === 'partial_refund';
  if (isRefund && isFullyRefunded(booking.paymentStatus, booking.totalAmount, booking.refundedAmount)) return 'Already fully refunded.';
  if (isRefund && booking.pendingRefund && booking.pendingRefund.action !== action) return 'A different refund is pending.';
  if (action === 'partial_refund' && !booking.hasPaymentIntent) return 'No Stripe payment is available to refund.';
  if (action === 'partial_refund' && !booking.pendingRefund && remainingRefundCents(booking) === null) return 'Remaining refund amount is unavailable.';
  if (action === 'partial_refund' && !booking.pendingRefund && (remainingRefundCents(booking) ?? 0) <= 1) return 'No partial refund amount is available.';
  if (action === 'hold_payout' && booking.payoutStatus === 'held') return 'Payout is already held.';
  if (action === 'release_payout' && booking.payoutStatus === 'released') return 'Payout is already released.';
  return null;
}

export function adminBookingActionMessage(
  booking: Pick<AdminBooking, 'id' | 'code'>,
  action: AdminBookingAction,
  status: number,
  result: { code?: string; message?: string; error?: string; refundState?: string },
  amountCents?: number | null,
  confirmation?: ConfirmedPartialRefund | null,
): string {
  const reference = booking.code || booking.id;
  if (status === 409) {
    const reason = result.message || result.error || 'The booking changed or the action cannot be completed.';
    return `Action conflict for ${reference}${result.code ? ` (${result.code})` : ''}: ${reason} Review the refreshed booking before retrying.`;
  }
  if (status < 200 || status >= 300) return result.message || result.error || `Booking ${reference}: action failed.`;
  const isRefund = action === 'full_refund' || action === 'partial_refund';
  if (isRefund && result.refundState === 'succeeded') {
    if (action === 'partial_refund' && confirmation) {
      const format = (cents: number) => `$${(cents / 100).toFixed(2)}`;
      return `Partial refund of ${format(confirmation.refundAmountCents)} completed for ${reference} (Total refunded: ${format(confirmation.refundedAmountCents)} / Remaining: ${format(confirmation.remainingAmountCents)}).`;
    }
    const refundedAmount = action === 'partial_refund' && amountCents != null ? ` ($${(amountCents / 100).toFixed(2)})` : '';
    return `${action === 'partial_refund' ? 'Partial refund' : 'Full refund'} completed for ${reference}${refundedAmount}.`;
  }
  if (isRefund && result.refundState === 'pending') {
    return `Refund pending for ${reference}; it has not been confirmed yet. Retry the same action to check its status.`;
  }
  if (action === 'hold_payout' || action === 'release_payout') {
    return `Payout ${action === 'hold_payout' ? 'held' : 'released'} for ${reference}. No funds were moved.`;
  }
  return `Booking ${reference}: ${result.message || 'Action completed; refund status is unconfirmed.'}`;
}

export async function refreshAdminBookingViews(
  loadList: () => Promise<{ notice: string; failed: boolean }>,
  loadOverview: () => Promise<void>,
): Promise<{ notice: string; failed: boolean }> {
  const [list, overviewError] = await Promise.all([
    loadList(),
    loadOverview().then(() => null, (error: unknown) => error instanceof Error ? error.message : 'Could not load booking overview.'),
  ]);
  return {
    failed: list.failed || overviewError !== null,
    notice: [
      list.failed ? `Could not refresh bookings: ${list.notice}` : list.notice,
      overviewError ? `Could not refresh booking overview: ${overviewError}` : '',
      list.failed || overviewError !== null ? 'Reload before retrying.' : '',
    ].filter(Boolean).join(' '),
  };
}

export function scheduleAdminOverviewRefresh(
  load: () => Promise<AdminBookingOverview>,
  onOverview: (overview: AdminBookingOverview) => void,
  onError: (error: unknown) => void,
): () => void {
  let active = true;
  let inFlight = false;
  const refresh = async () => {
    if (inFlight || document.visibilityState === 'hidden') return;
    inFlight = true;
    try {
      const overview = await load();
      if (active) onOverview(overview);
    } catch (error) {
      if (active) onError(error);
    } finally {
      inFlight = false;
    }
  };
  const timer = window.setInterval(() => { void refresh(); }, 15000);
  const onVisibilityChange = () => { if (document.visibilityState === 'visible') void refresh(); };
  document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    active = false;
    window.clearInterval(timer);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

export async function loadAdminBookingOverview(supabase: SupabaseClient, defaultCommissionPercent: number): Promise<AdminBookingOverview> {
  const rows: OverviewRow[] = [];
  let afterId: string | null = null;
  for (;;) {
    let query = supabase.from('bookings')
      .select('id, code, customer_id, customer_name, customer_email, payment_status, total_amount, refunded_amount, commission_amount, platform_fee')
      .order('id').limit(500);
    if (afterId !== null) query = query.gt('id', afterId);
    const result = await query;
    if (result.error) throw new Error(`Could not load booking totals: ${result.error.message}`);
    const page: OverviewRow[] = result.data ?? [];
    if (!page.length) break;
    if (typeof page[page.length - 1].id !== 'string' || (afterId !== null && page[page.length - 1].id <= afterId)) {
      throw new Error('Could not paginate booking totals.');
    }
    rows.push(...page);
    afterId = page[page.length - 1].id;
  }
  const profileIds = [...new Set(rows.filter((row) => Number(row.refunded_amount) > 0 && row.customer_id && (!text(row.customer_name) || !text(row.customer_email)))
    .map((row) => row.customer_id).filter((id): id is string => id !== null))];
  const profiles: AdminProfileRow[] = [];
  for (let i = 0; i < profileIds.length; i += 200) {
    const result = await supabase.from('profiles').select('id, full_name, email').in('id', profileIds.slice(i, i + 200));
    if (result.error) throw new Error(`Could not load refunded customer profiles: ${result.error.message}`);
    profiles.push(...(result.data ?? []));
  }
  return calculateAdminBookingOverview(rows, profiles, defaultCommissionPercent);
}

export function calculateAdminBookingOverview(rows: OverviewRow[], profiles: AdminProfileRow[], defaultCommissionPercent: number): AdminBookingOverview {
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  let grossCents = 0;
  let refundCents = 0;
  let commissionCents = 0;
  const refundedCustomers: AdminBookingOverview['refundedCustomers'] = [];
  const cents = (value: NullableAmount, name: string, allowNull = false): number => {
    if (value === null && allowNull) return 0;
    const parsed = amount(value);
    if (parsed === null || parsed < 0 || !Number.isSafeInteger(Math.round(parsed * 100))) throw new Error(`Invalid ${name} in booking overview.`);
    return Math.round(parsed * 100);
  };
  for (const row of rows) {
    const total = cents(row.total_amount, 'booking total', true);
    const refunded = cents(row.refunded_amount, 'refunded amount');
    const storedCommission = row.commission_amount === null
      ? (row.platform_fee === null ? 0 : cents(row.platform_fee, 'platform fee'))
      : cents(row.commission_amount, 'commission');
    const originalCommission = row.commission_amount !== null || storedCommission > 0
      ? storedCommission : Math.round(total * defaultCommissionPercent / 100);
    const fullRefund = refunded > 0 && isFullyRefunded(row.payment_status, row.total_amount, row.refunded_amount);
    grossCents += total;
    refundCents += refunded;
    commissionCents += row.payment_status === 'refunded' || (total === 0 && refunded > 0) ? 0
      : total > 0 ? Math.round(originalCommission * Math.max(0, total - refunded) / total) : originalCommission;
    if (refunded > 0) {
      const profile = row.customer_id ? profileById.get(row.customer_id) : undefined;
      refundedCustomers.push({
        id: row.id, code: text(row.code),
        customerName: text(row.customer_name) ?? text(profile?.full_name),
        customerEmail: text(row.customer_email) ?? text(profile?.email),
        refundedAmount: refunded / 100, fullRefund,
      });
    }
  }
  return {
    count: rows.length, gross: grossCents / 100, refunds: refundCents / 100,
    net: Math.max(0, grossCents - refundCents) / 100,
    commission: commissionCents / 100, refundedCustomers,
  };
}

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

export async function loadAdminBookings(supabase: SupabaseClient, bookingId?: string): Promise<{
  bookings: AdminBooking[];
  notices: string[];
  error: string | null;
}> {
  let query = supabase.from('bookings')
    .select('id, code, customer_id, customer_name, customer_email, provider_id, pro_id, provider_name, category, status, payment_status, service_date, preferred_date, preferred_time_slot, accepted_date, accepted_time_slot, total_amount, platform_fee, pro_payout')
    .order('created_at', { ascending: false })
    .limit(100);
  if (bookingId) query = query.eq('id', bookingId);
  const result = await query;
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
      supabase.from('admin_booking_refunds').select('booking_id, action, amount_cents, reason').eq('state', 'pending').in('booking_id', bookingIds),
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
      notices.push(`Pending refunds are unavailable: ${pendingResult.error.message}. Payment actions are disabled; apply phase_u_partial_refund_reason.sql.`);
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
