import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/service';
import { hasAdminAccess } from '@/lib/supabase/admin-access';
import { configuredStripeKey } from '@/lib/stripe-config';
import { executeAdminRefund } from '@/lib/lifemarket/admin-refunds';

type Action = 'full_refund' | 'partial_refund' | 'hold_payout' | 'release_payout';
const ACTIONS: Action[] = ['full_refund', 'partial_refund', 'hold_payout', 'release_payout'];

export async function POST(request: NextRequest) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Admin sign-in is required.' }, { status: 401 });
  const service = getServiceClient();
  if (!service) return NextResponse.json({ error: 'Supabase service access is not configured.' }, { status: 503 });
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 });
  const { data: profile, error: profileError } = await service.from('profiles').select('role').eq('id', auth.user.id).maybeSingle();
  if (profileError) return NextResponse.json({ error: 'Could not verify admin access.' }, { status: 503 });
  if (!hasAdminAccess(auth.user.email, profile?.role)) return NextResponse.json({ error: 'Admin access required.' }, { status: 403 });

  let body: unknown;
  try { body = await request.json(); }
  catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  const fields = body as Record<string, unknown>;
  const bookingId = typeof fields.bookingId === 'string' ? fields.bookingId : '';
  const action = typeof fields.action === 'string' && ACTIONS.includes(fields.action as Action) ? fields.action as Action : null;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId) || !action) {
    return NextResponse.json({ error: 'Invalid booking ID or action.' }, { status: 400 });
  }
  const { data: booking, error: bookingError } = await service.from('bookings')
    .select('id, status, payment_status, payment_mode, total_amount, refunded_amount, stripe_payment_intent_id, stripe_checkout_session_id')
    .eq('id', bookingId).maybeSingle();
  if (bookingError) return NextResponse.json({ error: `Could not load booking: ${bookingError.message}` }, { status: 503 });
  if (!booking) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });

  if (action === 'hold_payout' || action === 'release_payout' || !booking.stripe_payment_intent_id) {
    const { data, error } = await service.rpc('admin_booking_local_action', {
      p_booking_id: bookingId, p_admin_id: auth.user.id, p_action: action,
    });
    if (error) return NextResponse.json({ error: `Booking ${bookingId}: ${error.message}` }, { status: 409 });
    return NextResponse.json({ message: `Booking ${bookingId}: ${String(data)}` });
  }

  const cents = action === 'partial_refund' ? fields.amountCents : null;
  if (action === 'partial_refund' && (typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents <= 0)) {
    return NextResponse.json({ error: 'Enter a positive refund amount in dollars and cents.' }, { status: 400 });
  }
  const key = configuredStripeKey();
  if (!key) return NextResponse.json({ error: 'Stripe is not configured; no refund was attempted.' }, { status: 503 });
  const stripe = new Stripe(key);
  try {
    const result = await executeAdminRefund(stripe, service, booking, auth.user.id, action, typeof cents === 'number' ? cents : null, key.startsWith('sk_live_'));
    return NextResponse.json(result.status === 200 ? { message: result.message } : { error: result.message }, { status: result.status });
  } catch (error) {
    console.error('Admin refund failed or needs reconciliation:', error);
    return NextResponse.json({ error: `Booking ${bookingId}: refund could not be confirmed. Retry the same action or reconcile it in Stripe; do not submit a different refund.` }, { status: 502 });
  }
}
