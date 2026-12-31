import type { SupabaseClient } from '@supabase/supabase-js';

export const DEFAULT_PLATFORM_COMMISSION_RATE = 0.18;

export const PLATFORM_COMMISSION_RATES = {
  Bronze: 0.18,
  Silver: 0.16,
  Gold: 0.15,
} as const;

export type CommissionTier = keyof typeof PLATFORM_COMMISSION_RATES;

export const PLATFORM_COMMISSION_PERCENT_DEFAULTS = {
  Bronze: 18,
  Silver: 16,
  Gold: 15,
} as const;

export type CommissionRates = Record<CommissionTier, number>;

export const DEFAULT_COMMISSION_RATES: CommissionRates = { ...PLATFORM_COMMISSION_RATES };

const COMMISSION_FETCH_TIMEOUT_MS = 3000;
const COMMISSION_RATES_CACHE_MS = 5000;
export interface CommissionSettingRow {
  tier?: unknown;
  commission_rate?: unknown;
}

export interface CommissionSettingsResult {
  data: CommissionSettingRow[] | null;
  error: { message: string; code?: string; hint?: string | null } | null;
}

const commissionSettingsCache = new WeakMap<SupabaseClient, {
  promise?: Promise<CommissionSettingsResult>;
  value?: CommissionSettingsResult;
  expiresAt: number;
}>();

// Browser-side cache so synchronous quote helpers reflect saved rates.
// Server code passes rates explicitly instead of relying on this value.
let activeCommissionRates: CommissionRates = DEFAULT_COMMISSION_RATES;

export function setActiveCommissionRates(rates: CommissionRates): void {
  activeCommissionRates = rates;
}

export function commissionTierKey(tier?: string): CommissionTier | null {
  const normalizedTier = tier?.replace(/\s+Pro$/i, '');
  return normalizedTier === 'Bronze' || normalizedTier === 'Silver' || normalizedTier === 'Gold'
    ? normalizedTier
    : null;
}

export function isValidCommissionRate(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1;
}

// Missing, malformed, or out-of-range rows keep the hardcoded default.
export function normalizeCommissionRates(rows: unknown): CommissionRates {
  const rates: CommissionRates = { ...DEFAULT_COMMISSION_RATES };
  if (!Array.isArray(rows)) return rates;
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const { tier, commission_rate: rawRate } = row as Record<string, unknown>;
    const key = commissionTierKey(typeof tier === 'string' ? tier : undefined);
    const rate = rawRate == null || (typeof rawRate === 'string' && rawRate.trim() === '')
      ? NaN : Number(rawRate);
    if (key && isValidCommissionRate(rate)) rates[key] = rate;
  }
  return rates;
}

export async function fetchCommissionRates(client: SupabaseClient): Promise<CommissionRates> {
  const { data, error } = await fetchCommissionSettings(client);
  return error ? { ...DEFAULT_COMMISSION_RATES } : normalizeCommissionRates(data);
}

export async function fetchCommissionSettings(client: SupabaseClient): Promise<CommissionSettingsResult> {
  const cached = commissionSettingsCache.get(client);
  if (cached?.value && cached.expiresAt > Date.now()) return cached.value;
  if (cached?.promise && !cached.value && cached.expiresAt === 0) return cached.promise;

  const entry: {
    promise?: Promise<CommissionSettingsResult>;
    value?: CommissionSettingsResult;
    expiresAt: number;
  } = { expiresAt: 0 };
  const request = readCommissionSettings(client).then((result) => {
    if (commissionSettingsCache.get(client) === entry) {
      entry.value = result;
      entry.expiresAt = Date.now() + COMMISSION_RATES_CACHE_MS;
    }
    return result;
  });
  entry.promise = request;
  commissionSettingsCache.set(client, entry);
  return request;
}

export function invalidateCommissionSettingsCache(client: SupabaseClient): void {
  commissionSettingsCache.delete(client);
}

async function readCommissionSettings(client: SupabaseClient): Promise<CommissionSettingsResult> {
  try {
    const query = client
      .from('admin_commission_settings')
      .select('tier, commission_rate')
      .abortSignal(AbortSignal.timeout(COMMISSION_FETCH_TIMEOUT_MS));
    const { data, error } = await Promise.resolve(query);
    return {
      data: Array.isArray(data) ? data as CommissionSettingRow[] : null,
      error: error ? { message: error.message, code: error.code, hint: error.hint } : null,
    };
  } catch (error) {
    return {
      data: null,
      error: { message: error instanceof Error ? error.message : 'Could not load commission settings.' },
    };
  }
}

export function getPlatformCommissionRate(
  tier?: string,
  rates: CommissionRates = activeCommissionRates
): number {
  const key = commissionTierKey(tier);
  return key ? rates[key] : DEFAULT_PLATFORM_COMMISSION_RATE;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export const CUSTOMER_PLATFORM_FEE_RATE = 0.03;
export const CUSTOMER_PLATFORM_FEE_MIN = 3;
export const CUSTOMER_PROTECTION_FEE_RATE = 0.02;
export const CUSTOMER_PROTECTION_FEE_MIN = 2;
export const CUSTOMER_COMBINED_FEE_CAP = 49;

// Customer-side fees only. Pro commission is never added to the customer total.
export function calculateCustomerFees(serviceSubtotal: number): {
  platformFee: number;
  protectionFee: number;
} {
  const subtotal = roundMoney(Math.max(0, serviceSubtotal));
  const rawPlatformFee = roundMoney(Math.max(CUSTOMER_PLATFORM_FEE_MIN, subtotal * CUSTOMER_PLATFORM_FEE_RATE));
  const rawProtectionFee = roundMoney(Math.max(CUSTOMER_PROTECTION_FEE_MIN, subtotal * CUSTOMER_PROTECTION_FEE_RATE));
  const rawCombined = roundMoney(rawPlatformFee + rawProtectionFee);
  if (rawCombined <= CUSTOMER_COMBINED_FEE_CAP) {
    return { platformFee: rawPlatformFee, protectionFee: rawProtectionFee };
  }
  // Scale both fees proportionally so they sum to exactly the cap.
  const platformFee = roundMoney(CUSTOMER_COMBINED_FEE_CAP * rawPlatformFee / rawCombined);
  return {
    platformFee,
    protectionFee: roundMoney(CUSTOMER_COMBINED_FEE_CAP - platformFee),
  };
}

export function calculateCheckoutAmounts(
  labor: number,
  addOns: number,
  tier?: string,
  rates?: CommissionRates
) {
  const laborBase = roundMoney(labor);
  const addOnsTotal = roundMoney(addOns);
  const commissionRate = getPlatformCommissionRate(tier, rates);
  const commissionAmount = roundMoney(laborBase * commissionRate);
  const serviceSubtotal = roundMoney(laborBase + addOnsTotal);
  const { platformFee, protectionFee } = calculateCustomerFees(serviceSubtotal);
  return {
    commissionRate,
    commissionAmount,
    platformFee,
    protectionFee,
    totalAmount: roundMoney(serviceSubtotal + platformFee + protectionFee),
    proPayoutAmount: roundMoney(laborBase + addOnsTotal - commissionAmount),
  };
}

export function calculatePlatformCommission(
  bookingBaseAmount: number,
  tier?: string,
  rates?: CommissionRates
): number {
  return roundMoney(Math.max(0, bookingBaseAmount) * getPlatformCommissionRate(tier, rates));
}

export function calculatePayoutBreakdown(
  laborBaseAmount: number,
  addOnsAmount: number,
  tier?: string,
  rates?: CommissionRates
): {
  platformCommission: number;
  proPayout: number;
  stripeFee: number;
  netAfterFees: number;
} {
  const laborBase = roundMoney(Math.max(0, laborBaseAmount));
  const addOns = roundMoney(Math.max(0, addOnsAmount));
  const platformCommission = calculatePlatformCommission(laborBase, tier, rates);
  const gross = roundMoney(laborBase + addOns);
  const proPayout = roundMoney(gross - platformCommission);
  const stripeFee = gross > 0 ? roundMoney(gross * 0.029 + 0.30) : 0;
  return {
    platformCommission,
    proPayout,
    stripeFee,
    netAfterFees: roundMoney(proPayout - stripeFee),
  };
}

export function calculateEstimatedNet(
  bookings: ReadonlyArray<{
    totalAmount: number;
    baseAmount?: number;
    addOnsAmount?: number;
    protectionFee?: number;
    proPayoutAmount?: number;
    proPayout?: number;
    commissionRate?: number;
    paymentStatus?: string;
  }>,
  tier?: string,
): number {
  const nonnegative = (value: number | undefined): number =>
    typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0;
  const total = bookings.reduce((sum, booking) => {
    if (booking.paymentStatus === 'refunded') return sum;
    const addOns = nonnegative(booking.addOnsAmount);
    const base = nonnegative(booking.baseAmount);
    const totalAmount = nonnegative(booking.totalAmount);
    const protectionFee = nonnegative(booking.protectionFee);
    const labor = base > 0 ? base : Math.max(0, totalAmount - protectionFee - addOns);
    if (labor + addOns === 0) return sum;
    const breakdown = calculatePayoutBreakdown(labor, addOns, tier);
    const storedPayout = booking.proPayoutAmount ?? booking.proPayout;
    const payout = storedPayout !== undefined && Number.isFinite(storedPayout) && storedPayout >= 0
      ? storedPayout
      : isValidCommissionRate(booking.commissionRate)
        ? roundMoney(labor + addOns - labor * booking.commissionRate)
        : breakdown.proPayout;
    return sum + roundMoney(payout - breakdown.stripeFee);
  }, 0);
  return Math.max(0, roundMoney(total));
}
