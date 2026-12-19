import { NextResponse, type NextRequest } from 'next/server';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const supabase = await getSupabaseServerClient();
  if (!code || !supabase) {
    return NextResponse.redirect(new URL('/?auth=error', request.url));
  }

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  return NextResponse.redirect(
    new URL(error ? '/?auth=error' : '/?auth=success', request.url)
  );
}
