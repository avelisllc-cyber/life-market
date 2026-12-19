import 'server-only';

import { getSupabaseServerClient } from './server';
import { hasAdminAccess, isAdminEmail } from './admin-access';

export async function isAdminRequest(): Promise<boolean> {
  try {
    const supabase = await getSupabaseServerClient();
    if (!supabase) return false;

    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData?.user) return false;
    if (isAdminEmail(authData.user.email)) return true;

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', authData.user.id)
      .maybeSingle();
    if (profileError) {
      throw new Error('Could not verify the current user role for admin access.', {
        cause: profileError,
      });
    }

    return hasAdminAccess(authData.user.email, profile?.role);
  } catch (error) {
    console.error('Unexpected error while checking admin access.', error);
    return false;
  }
}
