import 'server-only';

import { createClient } from '@supabase/supabase-js';
import { DEFAULT_COMMISSION_RATES, fetchCommissionSettings, normalizeCommissionRates, type CommissionRates } from '@/lib/payout';
import { getSupabaseEnvironment } from './env';
import { getServiceClient } from './service';

export async function getCommissionRates(): Promise<CommissionRates> {
  const environment = getSupabaseEnvironment();
  if (!environment) return { ...DEFAULT_COMMISSION_RATES };
  const serviceClient = getServiceClient();
  const client = serviceClient ?? createClient(environment.url, environment.anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await fetchCommissionSettings(client);
  if (error || !data) {
    const hint = error?.hint ? ` ${error.hint}` : '';
    throw new Error(`Could not read commission settings with ${serviceClient ? 'service' : 'anonymous'} access: ${error?.message ?? 'No data returned.'}${hint}`);
  }
  return normalizeCommissionRates(data);
}
