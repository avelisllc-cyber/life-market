import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { getSupabaseEnvironment } from './env';

export function getServiceClient() {
  const environment = getSupabaseEnvironment();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!environment || !key || /your_|placeholder|replace|example/i.test(key)) return null;
  return createClient(environment.url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
