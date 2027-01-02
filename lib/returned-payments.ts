import 'server-only';

import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendAdminAlert } from '@/lib/admin-alerts';
import { commissionAfterRefund, isBankDisputeWon } from '@/lib/lifemarket/disputes';

// Keeps a booking in step with money that went back to the customer outside the
// app: a refund made in the Stripe dashboard, or a bank dispute. It writes only
// to the booking and never to the payout ledger, so a cancellation share that is
// paid by hand can never turn into an automatic payout.

const PAID_STATUSES = ['paid', 'captured', 'pending_customer_sign_off', 'released_to_pro', 'refunded'];
const cents = (value: unknown) => Math.round(Number(value ?? 0) * 100);
const dollars = (value: number) => `$${(value / 100).toFixed(2)}`;

type Booking = {
  id: string;
  code: string;
  status: string;
  payment_status: string;
  total_amount: number | string;
  refunded_at: string | null;
  commission_amount: number | string | null;
  original_commission_amount: number | string | null;
  cancellation_fee: number | string | null;
};

// Safe to repeat: everything is worked out again from what Stripe shows now.
// `notify` names the kind of event that may email the admin.
export async function syncReturnedMoney(
  stripe: Stripe, service: SupabaseClient, chargeId: string, notify: 'refund' | 'dispute' | null,
): Promise<void> {
  const charge = await stripe.charges.retrieve(chargeId);
  const intentId = typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id;
  if (!intentId) return;
  const refunds: Stripe.Refund[] = [];
  for await (const refund of stripe.refunds.list({ charge: chargeId, limit: 100 })) refunds.push(refund);
  const disputes: Stripe.Dispute[] = [];
  for await (const dispute of stripe.disputes.list({ payment_intent: intentId, limit: 100 })) disputes.push(dispute);

  const lost = disputes.filter((dispute) => dispute.status === 'lost');
  const open = disputes.find((dispute) => dispute.status !== 'lost' && !isBankDisputeWon(dispute.status));
  const disputeStatus = disputes.length === 0 ? null : open ? 'opened' : lost.length ? 'refunded' : 'resolved';

  const { data, error } = await service.from('bookings')
    .select('id, code, status, payment_status, total_amount, refunded_at, commission_amount, original_commission_amount, cancellation_fee')
    .eq('stripe_payment_intent_id', intentId).maybeSingle();
  if (error) throw new Error(`Could not load the booking of this payment: ${error.message}`);
  const booking = data as Booking | null;

  // Refunds started by the app (admin console, cancellation) record themselves.
  const madeOutside = refunds.some((refund) =>
    !refund.metadata?.admin_refund_operation_id && !refund.metadata?.cancellation_booking_id);
  if (booking && (madeOutside || disputes.length > 0)) {
    await recordOnBooking(service, booking, charge.amount_refunded, lost, disputeStatus);
  }

  if (notify === 'dispute' && (open || lost.length)) {
    const dispute = open ?? lost[0];
    const due = dispute.evidence_details?.due_by;
    const code = booking?.code ?? 'no booking';
    await alertOrFail(open ? `Bank dispute opened: ${code}` : `Bank dispute lost: ${code}`, [
      open ? 'A customer disputed a payment with their bank.' : 'The bank decided for the customer. The money was taken back.',
      '',
      `Booking code: ${code}`,
      `Disputed amount: ${dollars(dispute.amount)}`,
      `Stripe dispute: ${dispute.id} (${dispute.status})`,
      ...(open && due ? [`Answer it in Stripe before: ${new Date(due * 1000).toISOString().slice(0, 10)}`] : []),
      booking ? await proNote(service, booking) : 'No booking has this payment. Check it in Stripe.',
    ]);
  }

  // A refund only needs a person when the Pro has money for this booking, or is
  // about to be paid by hand. A cancellation's own refund is expected.
  const unexpected = refunds.some((refund) =>
    refund.status !== 'failed' && refund.status !== 'canceled' && !refund.metadata?.cancellation_booking_id);
  if (notify === 'refund' && booking && unexpected) {
    const note = await proNote(service, booking);
    if (note !== AUTOMATIC) {
      await alertOrFail(`Refund needs a look: ${booking.code}`, [
        'A payment was refunded.',
        '',
        `Booking code: ${booking.code}`,
        `Refunded in total: ${dollars(charge.amount_refunded)} of ${dollars(cents(booking.total_amount))}`,
        note,
      ]);
    }
  }
}

async function recordOnBooking(
  service: SupabaseClient, booking: Booking, refundedCents: number,
  lost: Stripe.Dispute[], disputeStatus: string | null,
) {
  const patch: Record<string, unknown> = disputeStatus ? { dispute_status: disputeStatus } : {};
  const totalCents = cents(booking.total_amount);
  if (PAID_STATUSES.includes(booking.payment_status) && totalCents > 0) {
    const returned = Math.min(totalCents, lost.reduce((sum, dispute) => sum + dispute.amount, refundedCents));
    const full = returned === totalCents;
    patch.refunded_amount = returned / 100;
    patch.payment_status = full ? 'refunded' : booking.payment_status === 'refunded' ? 'paid' : booking.payment_status;
    patch.refunded_at = full ? booking.refunded_at ?? new Date().toISOString() : null;
    const commission = booking.original_commission_amount ?? booking.commission_amount;
    if (commission != null) {
      patch.original_commission_amount = Number(commission);
      patch.commission_amount = commissionAfterRefund(Number(commission), totalCents / 100, returned / 100);
    }
  }
  if (Object.keys(patch).length === 0) return;
  const { error } = await service.from('bookings').update(patch).eq('id', booking.id);
  if (error) throw new Error(`Could not record the returned money: ${error.message}`);
}

const AUTOMATIC = 'The automatic Pro payout checks refunds and disputes before it sends any money.';

async function proNote(service: SupabaseClient, booking: Booking): Promise<string> {
  const { data, error } = await service.from('provider_payouts')
    .select('status, stripe_transfer_id').eq('booking_id', booking.id).maybeSingle();
  if (error) throw new Error(`Could not check the Pro payout: ${error.message}`);
  if (data?.stripe_transfer_id || data?.status === 'paid_out') {
    return 'The Pro was ALREADY PAID for this booking. Nothing was taken back; decide in Stripe whether to reverse the transfer.';
  }
  if (booking.status === 'cancelled' && cents(booking.cancellation_fee) > 0) {
    return 'The Pro\'s share of the late-cancellation fee is paid by hand. Do not pay it until you have checked this.';
  }
  return AUTOMATIC;
}

// A failed email fails the webhook, so Stripe delivers the event again.
async function alertOrFail(subject: string, lines: string[]) {
  if (!await sendAdminAlert(subject, lines)) throw new Error('Could not email the admin.');
}
