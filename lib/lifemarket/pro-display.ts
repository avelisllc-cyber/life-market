import type { ProBadgeTier } from '../lifeMarket';
import type { SupabaseClient } from '@supabase/supabase-js';

const pendingApprovedPros = new WeakMap<SupabaseClient, Promise<unknown[]>>();

export async function loadApprovedMarketplacePros(client: SupabaseClient) {
  const pending = pendingApprovedPros.get(client);
  if (pending) return pending;
  const request = fetchApprovedMarketplacePros(client);
  pendingApprovedPros.set(client, request);
  try {
    return await request;
  } finally {
    if (pendingApprovedPros.get(client) === request) pendingApprovedPros.delete(client);
  }
}

async function fetchApprovedMarketplacePros(client: SupabaseClient): Promise<unknown[]> {
  const { data, error } = await client.from('pros_public')
    .select('*').eq('status', 'approved').order('full_name', { ascending: true });
  if (error) throw new Error(error.message);
  return data ?? [];
}

export function isDisplayablePro(pro: { full_name?: string | null; base_price?: number | null }): boolean {
  return typeof pro.full_name === 'string' &&
    pro.full_name.trim().length > 0 &&
    typeof pro.base_price === 'number' &&
    Number.isFinite(pro.base_price) &&
    pro.base_price > 0;
}

export function normalizeEarnedProBadge(value: string | null | undefined): Exclude<ProBadgeTier, 'none'> | null {
  const normalized = value?.toLowerCase().replace(/[\s_-]+/g, '');
  if (normalized === 'gold' || normalized === 'goldpro') return 'gold';
  if (normalized === 'silver' || normalized === 'silverpro') return 'silver';
  if (normalized === 'bronze' || normalized === 'bronzepro') return 'bronze';
  return null;
}
