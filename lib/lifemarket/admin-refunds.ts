import Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';

type RefundBooking = { id: string; total_amount: number | string; refunded_amount: number | string | null; stripe_payment_intent_id: string };
type RefundAction = 'full_refund' | 'partial_refund';
type RefundState = 'succeeded' | 'pending' | 'failed';
type RefundSyncResult = { state: RefundState; refundedCents: number | null };

export async function executeAdminRefund(
  stripe: Stripe, service: SupabaseClient, booking: RefundBooking,
  adminId: string, action: RefundAction, cents: number | null, live: boolean,
  reason: string | null = null,
): Promise<{ status: number; message: string; refundState?: RefundState; refundAmountCents?: number; refundedAmountCents?: number; remainingAmountCents?: number }> {
  if ((action === 'full_refund' && cents !== null) ||
    (action === 'partial_refund' && (cents === null || !Number.isSafeInteger(cents) || cents <= 0))) {
    return { status: 400, message: 'Invalid refund amount.' };
  }
  const intent = await stripe.paymentIntents.retrieve(booking.stripe_payment_intent_id);
  if (intent.livemode !== live || intent.currency !== 'usd' || intent.status !== 'succeeded' ||
    intent.amount_received !== Math.round(Number(booking.total_amount) * 100) || !intent.latest_charge) {
    return { status: 409, message: 'Stripe payment does not match this completed booking payment.' };
  }
  const { data: pending, error: pendingError } = await service.from('admin_booking_refunds')
    .select('id, action, amount_cents, stripe_refund_id, created_at')
    .eq('booking_id', booking.id).eq('state', 'pending').maybeSingle();
  if (pendingError) return { status: 503, message: `Could not check pending refunds: ${pendingError.message}` };
  if (pending && (pending.action !== action || pending.amount_cents !== cents)) {
    return { status: 409, message: `Booking ${booking.id} has a different pending refund; retry that action first.` };
  }
  if (!pending) {
    if (cents !== null) {
      const totalCents = Math.round(Number(booking.total_amount) * 100);
      const refundedCents = booking.refunded_amount === null ? NaN : Math.round(Number(booking.refunded_amount) * 100);
      if (!Number.isSafeInteger(totalCents) || !Number.isSafeInteger(refundedCents) || refundedCents < 0 || refundedCents > totalCents) {
        return { status: 409, message: 'The booking refund balance is unavailable. Refresh before retrying.' };
      }
      if (cents >= totalCents - refundedCents) {
        return { status: 400, message: 'A partial refund must be less than the remaining booking payment.' };
      }
    }
    const chargeId = typeof intent.latest_charge === 'string' ? intent.latest_charge : intent.latest_charge.id;
    const charge = await stripe.charges.retrieve(chargeId);
    const remaining = charge.amount_captured - charge.amount_refunded;
    if (remaining <= 0) {
      return { status: 409, message: 'This payment is already fully refunded in Stripe. Refresh the booking before retrying.' };
    }
    if (cents !== null && cents >= remaining) {
      return { status: 400, message: 'A partial refund must be less than the remaining Stripe payment.' };
    }
  }
  const operationArgs = {
    p_booking_id: booking.id, p_admin_id: adminId,
    p_amount_cents: cents, p_payment_intent_id: intent.id,
    p_expected_refunded_cents: Math.round(Number(booking.refunded_amount ?? 0) * 100),
  };
  const { data: operation, error: startError } = action === 'partial_refund'
    ? await service.rpc('start_admin_partial_refund', { ...operationArgs, p_reason: reason })
    : await service.rpc('start_admin_booking_refund', { ...operationArgs, p_action: action });
  if (startError || !operation) return { status: 409, message: `Could not reserve refund: ${startError?.message ?? 'No operation returned.'}` };
  if (!operation.stripe_refund_id && Date.now() - Date.parse(operation.created_at) > 23 * 60 * 60 * 1000) {
    return { status: 409, message: `Booking ${booking.id}: refund outcome is unresolved and too old to retry safely. Reconcile it in Stripe before proceeding.` };
  }
  let refund: Stripe.Refund;
  try {
    refund = operation.stripe_refund_id
      ? await stripe.refunds.retrieve(operation.stripe_refund_id)
      : await stripe.refunds.create({
        payment_intent: intent.id,
        ...(cents !== null ? { amount: cents } : {}),
        metadata: { admin_refund_operation_id: operation.id, booking_id: booking.id },
      }, { idempotencyKey: `admin-refund-${operation.id}` });
  } catch (error) {
    if (error instanceof Stripe.errors.StripeInvalidRequestError && !operation.stripe_refund_id) {
      const { error: finishError } = await service.rpc('finish_admin_booking_refund', {
        p_operation_id: operation.id, p_payment_intent_id: intent.id,
        p_refund_id: null, p_state: 'failed', p_refunded_cents: null,
      });
      if (finishError) console.error('Could not record rejected refund:', finishError.message);
    }
    throw error;
  }
  if (action === 'partial_refund' && refund.amount !== cents) {
    throw new Error('Stripe refund amount does not match the requested partial refund.');
  }
  const { state, refundedCents } = await syncAdminRefundDetails(stripe, service, refund);
  const message = state === 'succeeded' ? 'Stripe refund succeeded.'
    : state === 'failed' ? 'Stripe refund failed; no refund is recorded as successful.'
    : 'Stripe refund is pending; retry this action to refresh its status.';
  const totalCents = Math.round(Number(booking.total_amount) * 100);
  const confirmedAmounts = action === 'partial_refund' && state === 'succeeded' && refund.status === 'succeeded' &&
    refundedCents !== null && cents !== null && Number.isSafeInteger(totalCents) &&
    Number.isSafeInteger(refundedCents) && refundedCents >= cents && refundedCents <= totalCents
    ? { refundAmountCents: cents, refundedAmountCents: refundedCents, remainingAmountCents: totalCents - refundedCents }
    : {};
  return { status: state === 'failed' ? 409 : 200, message: `Booking ${booking.id}: ${message}`, refundState: state, ...confirmedAmounts };
}

export async function syncAdminRefund(stripe: Stripe, service: SupabaseClient, refund: Stripe.Refund): Promise<RefundState> {
  return (await syncAdminRefundDetails(stripe, service, refund)).state;
}

async function syncAdminRefundDetails(stripe: Stripe, service: SupabaseClient, refund: Stripe.Refund): Promise<RefundSyncResult> {
  const operationId = refund.metadata?.admin_refund_operation_id;
  const paymentIntentId = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
  if (!operationId || !paymentIntentId) throw new Error('Stripe refund is missing its admin operation or payment intent.');
  const state = refund.status === 'succeeded' ? 'succeeded'
    : refund.status === 'failed' || refund.status === 'canceled' ? 'failed' : 'pending';
  let refundedCents: number | null = null;
  if (state !== 'pending' && refund.charge) {
    const chargeId = typeof refund.charge === 'string' ? refund.charge : refund.charge?.id;
    if (!chargeId) throw new Error('Stripe refund is missing its charge.');
    const charge = await stripe.charges.retrieve(chargeId);
    if (charge.currency !== 'usd' || (typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id) !== paymentIntentId) {
      throw new Error('Stripe refund charge does not match the payment.');
    }
    refundedCents = charge.amount_refunded;
  }
  if (state === 'succeeded' && refundedCents === null) throw new Error('Stripe refund is missing its charge.');
  const { data, error } = await service.rpc('finish_admin_booking_refund', {
    p_operation_id: operationId, p_payment_intent_id: paymentIntentId,
    p_refund_id: refund.id, p_state: state, p_refunded_cents: refundedCents,
  });
  if (error) throw new Error(`Could not persist Stripe refund: ${error.message}`);
  if (data !== 'succeeded' && data !== 'pending' && data !== 'failed') {
    throw new Error('Could not confirm the persisted refund state.');
  }
  return { state: data, refundedCents };
}
