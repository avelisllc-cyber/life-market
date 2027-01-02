import type { SupabaseClient } from '@supabase/supabase-js';

// The database alone decides who is an admin, with the same rule its row level
// security uses. `client` must carry the user's own session.
export async function checkIsAdmin(client: Pick<SupabaseClient, 'rpc'>) {
  const { data, error } = await client.rpc('is_life_market_admin');
  return { isAdmin: !error && data === true, error };
}
