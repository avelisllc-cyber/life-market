import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { authorizeAdminApi } from '@/lib/supabase/admin-api';
import { configuredStripeKey } from '@/lib/stripe-config';
import { executeAdminRefund } from '@/lib/lifemarket/admin-refunds';
import { isFullyRefunded } from '@/lib/lifemarket/admin-bookings';

type Action = 'full_refund' | 'partial_refund' | 'hold_payout' | 'release_payout';
const ACTIONS: Action[] = ['full_refund', 'partial_refund', 'hold_payout', 'release_payout'];

export async function POST(request: NextRequest) {
  const authorization = await authorizeAdminApi(request);
  if (authorization.response) return authorization.response;
  const { service, user } = authorization;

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
  const cents = action === 'partial_refund' ? fields.amountCents : null;
  if (action === 'partial_refund' && (typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents <= 0)) {
    return NextResponse.json({ error: 'Enter a positive refund amount in dollars and cents.' }, { status: 400 });
  }
  if (action === 'partial_refund' && fields.reason != null &&
    (typeof fields.reason !== 'string' || fields.reason.trim().length > 500)) {
    return NextResponse.json({ error: 'Refund reason must be text of at most 500 characters.' }, { status: 400 });
  }
  const reason = action === 'partial_refund' && typeof fields.reason === 'string' ? fields.reason.trim() || null : null;
  const { data: booking, error: bookingError } = await service.from('bookings')
    .select('id, status, payment_status, payment_mode, total_amount, refunded_amount, stripe_payment_intent_id, stripe_checkout_session_id')
    .eq('id', bookingId).maybeSingle();
  if (bookingError) return NextResponse.json({ error: `Could not load booking: ${bookingError.message}` }, { status: 503 });
  if (!booking) return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });

  const isPayout = action === 'hold_payout' || action === 'release_payout';
  const payoutLockedMessage = 'Payout actions are locked because this booking is fully refunded.';
  if (isPayout && isFullyRefunded(booking.payment_status, booking.total_amount, booking.refunded_amount)) {
    return NextResponse.json({ code: 'PAYOUT_FULLY_REFUNDED', message: payoutLockedMessage, error: payoutLockedMessage }, { status: 409 });
  }
  if (action === 'partial_refund' && !booking.stripe_payment_intent_id) {
    return NextResponse.json({ code: 'ADMIN_REFUND_CONFLICT', message: 'No Stripe payment is available to refund.', error: 'No Stripe payment is available to refund.' }, { status: 409 });
  }
  if (action === 'hold_payout' || action === 'release_payout' || !booking.stripe_payment_intent_id) {
    const { data, error } = await service.rpc(isPayout ? 'admin_booking_payout_action' : 'admin_booking_local_action', {
      p_booking_id: bookingId, p_admin_id: user.id, p_action: action,
    });
    if (error) {
      if (isPayout && error.code === 'P4091') {
        return NextResponse.json({ code: 'PAYOUT_FULLY_REFUNDED', message: payoutLockedMessage, error: payoutLockedMessage }, { status: 409 });
      }
      const message = `Booking ${bookingId}: ${error.message}`;
      return NextResponse.json({ code: 'ADMIN_BOOKING_ACTION_CONFLICT', message, error: message }, { status: 409 });
    }
    return NextResponse.json({ message: `Booking ${bookingId}: ${String(data)}` });
  }

  const key = configuredStripeKey();
  if (!key) return NextResponse.json({ error: 'Stripe is not configured; no refund was attempted.' }, { status: 503 });
  const stripe = new Stripe(key);
  try {
    const result = action === 'partial_refund'
      ? await executeAdminRefund(stripe, service, booking, user.id, action, typeof cents === 'number' ? cents : null, key.startsWith('sk_live_'), reason)
      : await executeAdminRefund(stripe, service, booking, user.id, action, null, key.startsWith('sk_live_'));
    return NextResponse.json(result.status === 200
      ? { message: result.message, refundState: result.refundState, refundAmountCents: result.refundAmountCents, refundedAmountCents: result.refundedAmountCents, remainingAmountCents: result.remainingAmountCents }
      : result.status === 409
        ? { code: 'ADMIN_REFUND_CONFLICT', message: result.message, error: result.message }
        : { error: result.message }, { status: result.status });
  } catch (error) {
    console.error('Admin refund failed or needs reconciliation:', error);
    return NextResponse.json({ error: `Booking ${bookingId}: refund could not be confirmed. Retry the same action or reconcile it in Stripe; do not submit a different refund.` }, { status: 502 });
  }
}
