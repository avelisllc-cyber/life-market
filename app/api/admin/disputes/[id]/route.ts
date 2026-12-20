import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { executeAdminRefund } from '@/lib/lifemarket/admin-refunds';
import { authorizeAdminApi } from '@/lib/supabase/admin-api';
import { configuredStripeKey } from '@/lib/stripe-config';

const DISPUTE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN_STATUSES = ['Under Review', 'Needs Info', 'External Chargeback'] as const;
const DECISIONS = ['full_refund', 'partial_refund', 'dismissed'] as const;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const authorization = await authorizeAdminApi(request);
  if (authorization.response) return authorization.response;
  const { service, user } = authorization;
  const { id } = await params;
  if (!DISPUTE_ID_PATTERN.test(id)) {
    return NextResponse.json({ error: 'Invalid dispute ID.' }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  const fields = body as Record<string, unknown>;
  const note = typeof fields.note === 'string' ? fields.note.trim() : '';
  if (note.length < 10 || note.length > 2000) {
    return NextResponse.json({ error: 'Enter decision notes between 10 and 2000 characters.' }, { status: 400 });
  }

  const { data: dispute, error: disputeError } = await service.from('disputes')
    .select('id, booking_id, status')
    .eq('id', id)
    .maybeSingle();
  if (disputeError) {
    return NextResponse.json({ error: `Could not load dispute: ${disputeError.message}` }, { status: 503 });
  }
  if (!dispute) return NextResponse.json({ error: 'Dispute not found.' }, { status: 404 });

  if (fields.action === 'status') {
    const status = typeof fields.status === 'string' &&
      ADMIN_STATUSES.includes(fields.status as (typeof ADMIN_STATUSES)[number])
      ? fields.status
      : null;
    if (!status) return NextResponse.json({ error: 'Invalid dispute status.' }, { status: 400 });
    const { data, error } = await service.rpc('admin_update_dispute', {
      p_dispute_id: id,
      p_admin_id: user.id,
      p_status: status,
      p_decision: null,
      p_note: note,
      p_refund_amount_cents: null,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ status: data });
  }

  const decision = typeof fields.decision === 'string' &&
    DECISIONS.includes(fields.decision as (typeof DECISIONS)[number])
    ? fields.decision
    : null;
  if (fields.action !== 'resolve' || !decision) {
    return NextResponse.json({ error: 'Choose a valid dispute action.' }, { status: 400 });
  }
  if (dispute.status === 'External Chargeback' && decision !== 'dismissed') {
    return NextResponse.json({
      error: 'This case is marked External Chargeback. Do not issue a duplicate refund while the chargeback is active.',
    }, { status: 409 });
  }

  const refundAmountCents = decision === 'partial_refund' ? fields.amountCents : null;
  if (decision === 'partial_refund' &&
      (typeof refundAmountCents !== 'number' || !Number.isSafeInteger(refundAmountCents) || refundAmountCents <= 0)) {
    return NextResponse.json({ error: 'Enter a positive partial refund amount in cents.' }, { status: 400 });
  }

  if (decision === 'full_refund' || decision === 'partial_refund') {
    const { data: booking, error: bookingError } = await service.from('bookings')
      .select('id, total_amount, refunded_amount, stripe_payment_intent_id, payment_status')
      .eq('id', dispute.booking_id)
      .maybeSingle();
    if (bookingError) {
      return NextResponse.json({ error: `Could not load booking payment: ${bookingError.message}` }, { status: 503 });
    }
    if (!booking?.stripe_payment_intent_id) {
      return NextResponse.json({ error: 'No Stripe payment is available for this refund decision.' }, { status: 409 });
    }
    const stripeKey = configuredStripeKey();
    if (!stripeKey) {
      return NextResponse.json({ error: 'Stripe is not configured; no refund was attempted.' }, { status: 503 });
    }
    try {
      const refund = await executeAdminRefund(
        new Stripe(stripeKey),
        service,
        { ...booking, stripe_payment_intent_id: booking.stripe_payment_intent_id },
        user.id,
        decision,
        decision === 'partial_refund' ? refundAmountCents as number : null,
        stripeKey.startsWith('sk_live_'),
        note,
      );
      if (refund.status !== 200 || refund.refundState !== 'succeeded') {
        return NextResponse.json({
          error: refund.message,
          refundState: refund.refundState,
        }, { status: refund.status === 200 ? 409 : refund.status });
      }
    } catch (error) {
      console.error(`Dispute ${id} refund could not be confirmed:`, error);
      return NextResponse.json({
        error: 'The refund could not be confirmed. Reconcile the booking payment before finalizing this case.',
      }, { status: 502 });
    }
  }

  const status = decision === 'dismissed' ? 'Dismissed' : 'Resolved (Refunded / Adjusted)';
  const { data, error } = await service.rpc('admin_update_dispute', {
    p_dispute_id: id,
    p_admin_id: user.id,
    p_status: status,
    p_decision: decision,
    p_note: note,
    p_refund_amount_cents: refundAmountCents,
  });
  if (error) {
    console.error(`Dispute ${id} could not be finalized after the refund decision:`, error);
    return NextResponse.json({
      error: `The refund may have succeeded, but the case could not be finalized: ${error.message}. Reconcile before retrying.`,
    }, { status: 503 });
  }
  return NextResponse.json({ status: data });
}
