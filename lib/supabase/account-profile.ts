import type { Session, SupabaseClient } from '@supabase/supabase-js';
import type { BackgroundCheckStatus } from '../../types/lifemarket';

export interface AccountProfile {
  id: string;
  email: string;
  full_name: string;
  role: 'customer' | 'pro' | 'admin';
  default_zip: string | null;
  phone: string | null;
}

export interface ProAccount {
  id: string;
  user_id: string;
  full_name: string;
  business_name: string;
  category: string;
  zip_codes: string[] | null;
  cslb_license_number: string | null;
  status: string;
  background_check_status: BackgroundCheckStatus;
  background_check_checked_at: string | null;
  background_check_provider: string | null;
  [key: string]: unknown;
}

type AccountProfileResult =
  | { ok: true; profile: AccountProfile; pro: ProAccount | null }
  | { ok: false; error: string };

const pendingProfiles = new Map<string, Promise<AccountProfileResult>>();

export async function loadAccountProfile(
  supabase: SupabaseClient,
  session: Session,
): Promise<AccountProfileResult> {
  const active = pendingProfiles.get(session.user.id);
  if (active) return active;
  const pending = fetchAccountProfile(supabase, session);
  pendingProfiles.set(session.user.id, pending);
  try {
    return await pending;
  } finally {
    if (pendingProfiles.get(session.user.id) === pending) pendingProfiles.delete(session.user.id);
  }
}

async function fetchAccountProfile(
  supabase: SupabaseClient,
  session: Session,
): Promise<AccountProfileResult> {
  const id = session.user.id;
  const email = session.user.email ?? '';
  const fullName = String(session.user.user_metadata?.full_name ?? '');
  const profileFields = 'id, email, full_name, role, default_zip, phone';
  const { data: currentProfile, error: profileError } = await supabase.from('profiles')
    .select(profileFields).eq('id', id).maybeSingle();
  if (profileError) {
    return { ok: false, error: `Could not load your account profile: ${profileError.message}` };
  }

  let profile = currentProfile as AccountProfile | null;
  if (!profile) {
    const { data, error } = await supabase.from('profiles').insert({
      id,
      email,
      full_name: fullName,
    }).select(profileFields).maybeSingle();
    if (error || !data) {
      return {
        ok: false,
        error: `Could not sync your account profile: ${error?.message ?? 'The inserted profile could not be loaded.'}`,
      };
    }
    profile = data as AccountProfile;
  } else if (profile.email !== email || profile.full_name !== fullName) {
    const { data, error } = await supabase.from('profiles')
      .update({ email, full_name: fullName }).eq('id', id)
      .select(profileFields).maybeSingle();
    if (error || !data) {
      return {
        ok: false,
        error: `Could not sync your account profile: ${error?.message ?? 'The updated profile could not be loaded.'}`,
      };
    }
    profile = data as AccountProfile;
  }

  const { data: pros, error: proError } = await supabase.from('pros').select('*')
    .eq('user_id', session.user.id).order('created_at', { ascending: false }).limit(1);
  if (proError) return { ok: false, error: `Could not load your Pro profile: ${proError.message}` };
  return { ok: true, profile, pro: (pros?.[0] as ProAccount | undefined) ?? null };
}
