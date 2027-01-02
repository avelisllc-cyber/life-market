import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getServiceClient } from '@/lib/supabase/service';
import { forPro, PRO_BOOKING_COLUMNS } from '@/lib/lifemarket/pro-bookings';

export async function GET(request: NextRequest) {
  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Supabase service is unavailable.' }, { status: 503 });
  }

  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  let userId: string | null = null;
  if (token) {
    const { data, error } = await service.auth.getUser(token);
    if (!error && data.user) userId = data.user.id;
  }
  if (!userId) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';
    if (!url || !anonKey) {
      return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
    }
    const cookieStore = await cookies();
    const authClient = createServerClient(url, anonKey, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: () => {
          // Read-only in this route.
        },
      },
    });
    const { data, error } = await authClient.auth.getUser();
    if (!error && data.user) userId = data.user.id;
  }
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }

  // Resolve this user's pro id(s) server-side (service role bypasses RLS).
  const { data: pros, error: prosError } = await service
    .from('pros')
    .select('id')
    .eq('user_id', userId);
  if (prosError) {
    return NextResponse.json({ error: 'Could not load provider account.' }, { status: 503 });
  }
  const proIds = (pros ?? []).map((pro) => String(pro.id));
  if (proIds.length === 0) {
    return NextResponse.json({ bookings: [] });
  }

  const { data: bookings, error } = await service
    .from('bookings')
    .select(PRO_BOOKING_COLUMNS)
    .in('provider_id', proIds)
    .order('created_at', { ascending: false });
  if (error) {
    return NextResponse.json({ error: 'Could not load provider bookings.' }, { status: 503 });
  }
  const viewer = userId;
  const rows = (bookings ?? []) as unknown as Record<string, unknown>[];
  return NextResponse.json({ bookings: rows.map((row) => forPro(row, viewer)), proIds });
}