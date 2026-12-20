import 'server-only';
import { createClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';
import { getServiceClient } from './service';
import { getSupabaseEnvironment } from './env';
import { getSupabaseServerClient } from './server';
import { hasAdminAccess, isAdminEmail } from './admin-access';

export async function authorizeAdminApi(request: Request) {
  try {
    return await checkAdminApiAccess(request);
  } catch (error) {
    console.error('Unexpected error while checking admin API access:', error);
    return { response: NextResponse.json({ code: 'ADMIN_ACCESS_CHECK_FAILED', error: 'Could not verify admin access.' }, { status: 503 }) };
  }
}

async function checkAdminApiAccess(request: Request) {
  const authorization = request.headers.get('authorization');
  const token = authorization?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if ((authorization && !token) || (!token && request.method !== 'GET')) {
    return { response: NextResponse.json({ code: 'ADMIN_SESSION_REQUIRED', error: 'Admin sign-in is required.' }, { status: 401 }) };
  }
  const environment = getSupabaseEnvironment();
  if (!environment) {
    return { response: NextResponse.json({ code: 'SUPABASE_CONFIG_MISSING', error: 'Supabase is not configured.' }, { status: 503 }) };
  }
  const sessionClient = token
    ? createClient(environment.url, environment.anonKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    })
    : await getSupabaseServerClient();
  if (!sessionClient) {
    return { response: NextResponse.json({ code: 'SUPABASE_CONFIG_MISSING', error: 'Supabase is not configured.' }, { status: 503 }) };
  }
  const { data: auth, error: authError } = await sessionClient.auth.getUser(token);
  if (authError && (authError.status === 429 || (authError.status ?? 0) >= 500 || (!authError.status && authError.name !== 'AuthSessionMissingError'))) {
    console.error('Could not verify admin session:', authError);
    return { response: NextResponse.json({ code: 'ADMIN_SESSION_CHECK_FAILED', error: 'Could not verify admin session.' }, { status: 503 }) };
  }
  if (authError || !auth.user) {
    return { response: NextResponse.json({ code: 'ADMIN_SESSION_REQUIRED', error: 'Your session has expired. Sign in again.' }, { status: 401 }) };
  }
  if (!isAdminEmail(auth.user.email)) {
    const { data: profile, error: profileError } = await sessionClient.from('profiles').select('role').eq('id', auth.user.id).maybeSingle();
    if (profileError) {
      console.error('Could not verify admin role:', profileError);
      return { response: NextResponse.json({ code: 'ADMIN_PROFILE_CHECK_FAILED', error: 'Could not verify admin access.' }, { status: 503 }) };
    }
    if (!hasAdminAccess(auth.user.email, profile?.role)) {
      return { response: NextResponse.json({ code: 'ADMIN_ACCESS_REQUIRED', error: 'Admin access required.' }, { status: 403 }) };
    }
  }
  const service = getServiceClient();
  if (!service) return { response: NextResponse.json({ code: 'SUPABASE_SERVICE_CONFIG_MISSING', error: 'Supabase service access is not configured.' }, { status: 503 }) };
  return { service, user: auth.user };
}
