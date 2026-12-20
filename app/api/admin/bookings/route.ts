import { NextResponse } from 'next/server';
import { authorizeAdminApi } from '@/lib/supabase/admin-api';
import { loadAdminBookingOverview, loadAdminBookings } from '@/lib/lifemarket/admin-bookings';
import { PLATFORM_COMMISSION_PERCENT_DEFAULTS } from '@/lib/payout';

export async function GET(request: Request) {
  const authorization = await authorizeAdminApi(request);
  if (authorization.response) return authorization.response;
  const params = new URL(request.url).searchParams;
  const view = params.get('view');
  if (view !== 'overview' && view !== 'list') {
    return NextResponse.json({ code: 'INVALID_BOOKING_VIEW', error: 'Invalid booking view.' }, { status: 400 });
  }
  try {
    if (view === 'overview') {
      const overview = await loadAdminBookingOverview(authorization.service, PLATFORM_COMMISSION_PERCENT_DEFAULTS.Bronze);
      return NextResponse.json({ overview }, { headers: { 'Cache-Control': 'private, no-store' } });
    }
    const bookingId = params.get('bookingId');
    if (bookingId !== null && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) {
      return NextResponse.json({ code: 'INVALID_BOOKING_ID', error: 'Invalid booking ID.' }, { status: 400 });
    }
    const result = await loadAdminBookings(authorization.service, bookingId ?? undefined);
    if (result.error) return NextResponse.json({ code: 'ADMIN_BOOKINGS_LOAD_FAILED', error: result.error }, { status: 503 });
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    console.error('Could not load admin bookings:', error);
    return NextResponse.json({ code: 'ADMIN_BOOKINGS_LOAD_FAILED', error: error instanceof Error ? error.message : 'Could not load bookings.' }, { status: 503 });
  }
}
