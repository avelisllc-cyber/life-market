import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import { losAngelesToday } from '@/lib/lifemarket/availability';
import { isBankDisputeWon } from '@/lib/lifemarket/disputes';

// Sends Pro payouts. Money leaves only when the database and Stripe both show
// that the customer paid, and one booking is never transferred twice.
//
// Ledger states used here: 'pending_clearance' (waiting), 'available' (claimed
// by a running release), 'paid_out' (transfer created).

const OPEN_DISPUTES = ['Submitted', 'Under Review', 'Needs Info', 'External Chargeback'];
// A claim older than this is treated as abandoned and picked up again.
const CLAIM_TIMEOUT_MS = 10 * 60 * 1000;
const BATCH_SIZE = 50;

type PayoutRow = {
  id: string;
  booking_id: string;
  provider_id: string;
  status: string;
  net_amount_cents: number | null;
  updated_at: string;
};

type BookingRow = {
  id: string;
  status: string;
  payment_status: string | null;
  provider_id: string | null;
  total_amount: number | string | null;
  pro_payout: number | string | null;
  refunded_amount: number | string | null;
  dispute_status: string | null;
  payout_status: string | null;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  service_date: string | null;
  preferred_date: string | null;
  accepted_date: string | null;
  cancelled_by: string | null;
  cancellation_fee: number | string | null;
};

type Outcome =
  | { outcome: 'paid'; transferId: string }
  | { outcome: 'skipped' | 'error'; reason: string };

export type PayoutResult = { payoutId: string; bookingId: string } & Outcome;

const skip = (reason: string): Outcome => ({ outcome: 'skipped', reason });
const cents = (value: unknown) => Math.round(Number(value) * 100);

// After a partial refund the Pro keeps the same share of what the customer
// still paid, as the platform does with its commission.
function amountOwed(booking: BookingRow, netCents: number): number {
  const total = cents(booking.total_amount);
  return Math.round(netCents * (total - cents(booking.refunded_amount ?? 0)) / total);
}

function unwrap<T>({ data, error }: { data: T; error: { message: string } | null }, action: string): T {
  if (error) throw new Error(`Could not ${action}: ${error.message}`);
  return data;
}

function bookingProblem(booking: BookingRow, row: PayoutRow, today: string): string | null {
  // A cancellation share is paid by hand. Sending it here too would pay twice.
  if (booking.cancelled_by || Number(booking.cancellation_fee ?? 0) > 0) {
    return 'Booking was cancelled. Any Pro share is paid by hand.';
  }
  if (booking.status !== 'completed') return 'Job is not completed.';
  if (booking.payment_status !== 'paid') return 'Booking is not paid.';
  // The assigned Pro is bookings.provider_id. bookings.pro_id is not filled.
  if (!booking.provider_id || booking.provider_id !== row.provider_id) return 'Payout and booking name different Pros.';
  const refunded = cents(booking.refunded_amount ?? 0);
  if (!(refunded >= 0 && refunded < cents(booking.total_amount))) return 'Booking is fully refunded.';
  if (booking.dispute_status && !['none', 'resolved'].includes(booking.dispute_status)) return 'Booking has an open dispute.';
  if (booking.payout_status === 'held') return 'Payout is on hold.';
  const dates = [booking.service_date, booking.preferred_date, booking.accepted_date].filter(Boolean) as string[];
  if (dates.length === 0 || dates.some((date) => date > today)) return 'Service date has not arrived.';
  const net = row.net_amount_cents ?? 0;
  if (!(net > 0) || net !== cents(booking.pro_payout) || !(net <= cents(booking.total_amount))) {
    return 'Payout amount does not match the booking.';
  }
  if (!(amountOwed(booking, net) > 0)) return 'Nothing is left to pay after the refund.';
  if (!booking.stripe_checkout_session_id || !booking.stripe_payment_intent_id) {
    return 'Booking has no Stripe payment to verify.';
  }
  return null;
}

// Looks at Stripe itself, so a transfer that was sent but never saved is found.
async function earlierTransfers(stripe: Stripe, destination: string, bookingId: string) {
  const found: Stripe.Transfer[] = [];
  for await (const transfer of stripe.transfers.list({ destination, limit: 100 })) {
    if (transfer.metadata?.booking_id === bookingId || transfer.transfer_group === `booking-${bookingId}`) {
      found.push(transfer);
    }
  }
  return found;
}

async function recordPaid(
  service: SupabaseClient, row: PayoutRow, transfer: Stripe.Transfer, accountId: string,
): Promise<Outcome> {
  const transferId = transfer.id;
  unwrap(await service.from('provider_payouts').update({
    status: 'paid_out',
    // What was really sent; less than first planned after a partial refund.
    net_amount_cents: transfer.amount ?? row.net_amount_cents,
    stripe_transfer_id: transferId,
    stripe_account_id: accountId,
    updated_at: new Date().toISOString(),
  }).eq('id', row.id).is('stripe_transfer_id', null), `record transfer ${transferId}`);
  const { error } = await service.from('bookings').update({ payout_status: 'paid' }).eq('id', row.booking_id);
  if (error) console.error('[payouts] could not mark booking paid:', row.booking_id, error.message);
  return { outcome: 'paid', transferId };
}

async function payClaimed(
  service: SupabaseClient, stripe: Stripe, row: PayoutRow, now: Date,
): Promise<Outcome> {
  const booking = unwrap(await service.from('bookings')
    .select('id, status, payment_status, provider_id, total_amount, pro_payout, refunded_amount, dispute_status, payout_status, stripe_checkout_session_id, stripe_payment_intent_id, service_date, preferred_date, accepted_date, cancelled_by, cancellation_fee')
    .eq('id', row.booking_id).maybeSingle(), 'load the booking') as BookingRow | null;
  if (!booking) return skip('Booking not found.');

  const pro = unwrap(await service.from('pros').select('stripe_account_id')
    .eq('id', row.provider_id).maybeSingle(), 'load the Pro') as { stripe_account_id: string | null } | null;
  const accountId = pro?.stripe_account_id;
  if (!accountId) return skip('Pro has not connected Stripe.');

  // Money that already left is recorded and never sent again, whatever the
  // booking looks like now.
  const earlier = await earlierTransfers(stripe, accountId, booking.id);
  if (earlier.length > 0) {
    const kept = earlier.find((transfer) => !transfer.reversed);
    if (!kept) return skip('An earlier transfer was reversed. Check it in Stripe.');
    return recordPaid(service, row, kept, accountId);
  }

  const problem = bookingProblem(booking, row, losAngelesToday(now));
  if (problem) return skip(problem);

  const disputes = unwrap(await service.from('disputes').select('id')
    .eq('booking_id', booking.id).in('status', OPEN_DISPUTES).limit(1), 'check disputes');
  if (disputes && disputes.length > 0) return skip('Booking has an open dispute.');

  const account = await stripe.accounts.retrieve(accountId);
  if (account.metadata?.pros_id !== booking.provider_id) return skip('Stripe account does not belong to this Pro.');
  if (account.capabilities?.transfers !== 'active' || !account.payouts_enabled) {
    return skip('Pro Stripe account is not ready.');
  }

  const session = await stripe.checkout.sessions.retrieve(booking.stripe_checkout_session_id!, {
    expand: ['payment_intent.latest_charge'],
  });
  const intent = typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const charge = intent && typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  if (session.livemode || session.metadata?.booking_id !== booking.id || session.payment_status !== 'paid' ||
      session.currency !== 'usd' || session.amount_total !== cents(booking.total_amount) ||
      intent?.id !== booking.stripe_payment_intent_id || intent.status !== 'succeeded' ||
      charge?.status !== 'succeeded') {
    return skip('Stripe does not confirm this payment.');
  }
  if (charge.refunded || charge.amount_refunded !== cents(booking.refunded_amount ?? 0)) {
    return skip('Stripe and the booking show different refunds.');
  }
  // Stripe keeps "disputed" on a charge even after the dispute is won.
  if (charge.disputed) {
    const { data } = await stripe.disputes.list({ payment_intent: intent.id, limit: 100 });
    if (data.length === 0 || !data.every((dispute) => isBankDisputeWon(dispute.status))) {
      return skip('Stripe shows a bank dispute.');
    }
  }

  // No transfer_group: with source_transaction Stripe may assign its own.
  const transfer = await stripe.transfers.create({
    amount: amountOwed(booking, row.net_amount_cents!),
    currency: 'usd',
    destination: accountId,
    source_transaction: charge.id,
    metadata: { booking_id: booking.id, payout_id: row.id },
  }, { idempotencyKey: `payout-${booking.id}` });
  return recordPaid(service, row, transfer, accountId);
}

async function releaseOne(
  service: SupabaseClient, stripe: Stripe, row: PayoutRow, now: Date,
): Promise<Outcome> {
  const busy = skip('Another run is working on this payout.');
  if (row.status === 'available' && now.getTime() - Date.parse(row.updated_at) < CLAIM_TIMEOUT_MS) return busy;

  // Claim the row. It only succeeds if nobody changed it since it was read.
  const claimed = unwrap(await service.from('provider_payouts')
    .update({ status: 'available', updated_at: now.toISOString() })
    .eq('id', row.id).eq('status', row.status).eq('updated_at', row.updated_at)
    .is('stripe_transfer_id', null)
    .select('id').maybeSingle(), 'claim the payout');
  if (!claimed) return busy;

  let result: Outcome;
  try {
    result = await payClaimed(service, stripe, row, now);
  } catch (error) {
    console.error('[payouts] payout failed:', row.id, error);
    result = { outcome: 'error', reason: error instanceof Error ? error.message : 'Payout failed.' };
  }
  if (result.outcome !== 'paid') {
    // Hand the row back. The next run checks Stripe before sending anything.
    const { error } = await service.from('provider_payouts')
      .update({ status: 'pending_clearance', updated_at: new Date().toISOString() })
      .eq('id', row.id).eq('status', 'available').is('stripe_transfer_id', null);
    if (error) console.error('[payouts] could not release the claim:', row.id, error.message);
  }
  return result;
}

export async function releaseDuePayouts(
  service: SupabaseClient, stripe: Stripe, now = new Date(),
): Promise<PayoutResult[]> {
  // Oldest change first, so skipped rows cannot keep newer ones waiting.
  const rows = unwrap(await service.from('provider_payouts')
    .select('id, booking_id, provider_id, status, net_amount_cents, updated_at')
    .in('status', ['pending_clearance', 'available'])
    .is('stripe_transfer_id', null)
    .lte('available_at', now.toISOString())
    .order('updated_at', { ascending: true })
    .limit(BATCH_SIZE), 'load pending payouts') as PayoutRow[];

  const results: PayoutResult[] = [];
  for (const row of rows) {
    let outcome: Outcome;
    try {
      outcome = await releaseOne(service, stripe, row, now);
    } catch (error) {
      console.error('[payouts] payout failed:', row.id, error);
      outcome = { outcome: 'error', reason: error instanceof Error ? error.message : 'Payout failed.' };
    }
    results.push({ payoutId: row.id, bookingId: row.booking_id, ...outcome });
  }
  return results;
}
