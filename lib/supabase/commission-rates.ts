import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { DEFAULT_COMMISSION_RATES, fetchCommissionSettings, normalizeCommissionRates, type CommissionRates } from '@/lib/payout';
import { getSupabaseEnvironment } from './env';
import { getServiceClient } from './service';

export type CommissionRatesSource = 'live' | 'cache' | 'default';

// Short-lived in-memory cache of the last successfully fetched rates, so a
// transient DB/config hiccup can serve recent good values instead of hard
// defaults. 5s TTL matches the existing client-side fetch timeout window.
const FALLBACK_CACHE_TTL_MS = 5000;
let lastGoodRates: { rates: CommissionRates; fetchedAt: number } | null = null;

// Source of the most recent getCommissionRates() call, used by the API route
// to emit the X-Commission-Rates-Source response header.
let lastCommissionRatesSource: CommissionRatesSource = 'default';

export function getCommissionRatesSource(): CommissionRatesSource {
  return lastCommissionRatesSource;
}

export function invalidateCommissionRatesCache(): void {
  lastGoodRates = null;
  lastCommissionRatesSource = 'default';
}

function isFresh(entry: { rates: CommissionRates; fetchedAt: number }): boolean {
  return Date.now() - entry.fetchedAt < FALLBACK_CACHE_TTL_MS;
}

function errorDetail(error: unknown): { code?: string; message?: string; details?: string } {
  if (error == null) return { message: '-' };
  const record = error as unknown as Record<string, unknown>;
  return {
    code: record.code == null ? undefined : String(record.code),
    message: typeof record.message === 'string' ? record.message : String(error),
    details:
      record.details == null && record.detail == null && record.hint == null
        ? undefined
        : String(record.details ?? record.detail ?? record.hint),
  };
}

export async function getCommissionRates(): Promise<CommissionRates> {
  const start = Date.now();
  const environment = getSupabaseEnvironment();

  const fail = (
    stage: string,
    err?: unknown,
    clientMode = 'none',
    allowCache = true,
  ): CommissionRates => {
    const elapsed = Date.now() - start;
    const detail = errorDetail(err ?? null);
    console.error(
      `[commission-rates] ${stage} failed after ${elapsed}ms; using fallback commission rates. ` +
      `env=${environment ? 'configured' : 'MISSING (NEXT_PUBLIC_SUPABASE_URL/ANON_KEY)'}; ` +
      `client=${clientMode}; code=${detail.code ?? '-'}; message=${detail.message ?? '-'}` +
      (detail.details ? `; details=${detail.details}` : ''),
    );
    lastCommissionRatesSource = 'default';
    if (allowCache && lastGoodRates && isFresh(lastGoodRates)) {
      console.warn('[commission-rates] serving last known good rates from in-memory cache.');
      lastCommissionRatesSource = 'cache';
      return lastGoodRates.rates;
    }
    return { ...DEFAULT_COMMISSION_RATES };
  };

  if (!environment) {
    return fail('supabase environment', undefined, 'none', false);
  }

  const serviceClient = getServiceClient();
  const client = serviceClient ?? createClient(environment.url, environment.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data, error } = await fetchCommissionSettings(client);

  if (error || !data) {
    return fail('supabase commission-settings read', error, serviceClient ? 'service_role' : 'anonymous');
  }

  const rates = normalizeCommissionRates(data);
  lastGoodRates = { rates, fetchedAt: Date.now() };
  lastCommissionRatesSource = 'live';
  return rates;
}
