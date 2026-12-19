import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseEnvironment } from './env';

export const isSupabaseConfigured = getSupabaseEnvironment() !== null;

let browserClient: SupabaseClient | null = null;

export function getSupabaseClient(): SupabaseClient | null {
  const environment = getSupabaseEnvironment();
  if (!environment) return null;
  if (!browserClient) {
    browserClient = createBrowserClient(environment.url, environment.anonKey);
  }
  return browserClient;
}