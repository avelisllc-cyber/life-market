import 'server-only';

import { getSupabaseServerClient } from './server';
import { checkIsAdmin } from './admin-access';

export async function isAdminRequest(): Promise<boolean> {
  try {
    const supabase = await getSupabaseServerClient();
    if (!supabase) return false;

    const { data: authData, error: authError } = await supabase.auth.getUser();
    if (authError || !authData?.user) return false;
    const { isAdmin, error } = await checkIsAdmin(supabase);
    if (error) {
      throw new Error('Could not verify the current user role for admin access.', {
        cause: error,
      });
    }

    return isAdmin;
  } catch (error) {
    console.error('Unexpected error while checking admin access.', error);
    return false;
  }
}
