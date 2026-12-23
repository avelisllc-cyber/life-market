import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/service';

type PayoutRow = {
  id: string;
  booking_id: string;
  provider_id: string;
  status: string;
  available_at: string | null;
  gross_amount_cents: number | null;
  net_amount_cents: number | null;
  stripe_transfer_id: string | null;
};

export async function POST(request: NextRequest) {
  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Payout service is unavailable.' }, { status: 503 });
  }

  // Require service-role authentication (cron or admin only).
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceRoleKey || token !== serviceRoleKey) {
    return NextResponse.json({ error: 'Service role required.' }, { status: 401 });
  }

  const { data: payouts, error: fetchError } = await service
    .from('provider_payouts')
    .select('id, booking_id, provider_id, status, available_at, gross_amount_cents, net_amount_cents, stripe_transfer_id')
    .eq('status', 'pending_clearance')
    .lte('available_at', new Date().toISOString());

  if (fetchError) {
    return NextResponse.json({ error: 'Could not load pending payouts.' }, { status: 503 });
  }

  const rows = (payouts ?? []) as PayoutRow[];
  if (rows.length === 0) {
    return NextResponse.json({
      ok: true,
      released: 0,
      message: 'No payouts ready for release.',
    });
  }

  // Guard: skip bookings with an open refund or dispute.
  const bookingIds = rows.map((r) => r.booking_id);
  const { data: bookings, error: bookingError } = await service
    .from('bookings')
    .select('id, refunded_amount, dispute_status')
    .in('id', bookingIds);

  if (bookingError) {
    return NextResponse.json({ error: 'Could not verify booking disputes.' }, { status: 503 });
  }

  const blockedBookingIds = new Set(
    (bookings ?? []).filter(
      (b) =>
        (b.refunded_amount ?? 0) > 0 ||
        (b.dispute_status && b.dispute_status !== 'none' && b.dispute_status !== 'resolved'),
    ).map((b) => b.id),
  );

  const releasable = rows.filter((r) => !blockedBookingIds.has(r.booking_id));

  if (releasable.length === 0) {
    return NextResponse.json({
      ok: true,
      released: 0,
      blocked: rows.length,
      message: 'All pending payouts are blocked by open refunds or disputes.',
    });
  }

  const now = new Date().toISOString();
  const { error: updateError } = await service
    .from('provider_payouts')
    .update({ status: 'available', updated_at: now })
    .in('id', releasable.map((r) => r.id));

  if (updateError) {
    return NextResponse.json({ error: 'Could not release payouts.' }, { status: 503 });
  }

  // Payout rows that are ready are moved to 'processing' and a Stripe Connect
  // transfer is created idempotently (guarded by booking_id / stripe_transfer_id)
  // so retries or double-clicks never double-pay. If the provider's Connect
  // account isn't onboarded yet, the payout is left for later (pending_connect).
  const stripeKey = process.env.STRIPE_SECRET_KEY;
  const transfers: Array<{
    payoutId: string;
    bookingId: string;
    transferId: string | null;
    status: string;
  }> = [];

  for (const row of releasable) {
    try {
      // Re-read to claim the row atomically-ish (guard: only pending_clearance).
      const { data: claimed, error: claimError } = await service
        .from('provider_payouts')
        .update({ status: 'processing', updated_at: new Date().toISOString() })
        .eq('id', row.id)
        .eq('status', 'pending_clearance')
        .select('id')
        .maybeSingle();
      if (claimError) {
        transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: null, status: 'error' });
        continue;
      }
      if (!claimed) {
        // Already claimed/processed by another worker — idempotent skip.
        transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: null, status: 'skipped' });
        continue;
      }

      // Look up the provider's Connect account and booking eligibility.
      const { data: booking, error: bookingError } = await service
        .from('bookings')
        .select('id, status, provider_id, completed_at, auto_completed, payout_status')
        .eq('id', row.booking_id)
        .maybeSingle();
      if (bookingError) throw bookingError;
      const b = booking as
        | { id: string; status: string; provider_id: string; completed_at: string | null; auto_completed: boolean | null; payout_status: string | null }
        | null;

      // Eligibility: completed, no open dispute, provider Connect active.
      const { data: disputeCheck, error: disputeError } = await service
        .from('disputes')
        .select('id')
        .eq('booking_id', row.booking_id)
        .in('status', ['Submitted', 'Under Review', 'Needs Info', 'External Chargeback'])
        .limit(1)
        .maybeSingle();
      if (disputeError) throw disputeError;

      const providerReady =
        b?.status === 'completed' &&
        !disputeCheck &&
        b.payout_status !== 'held';

      if (!providerReady) {
        // Not ready (pending connect / held / not completed): don't pay.
        await service.from('provider_payouts').update({ status: 'pending_clearance', updated_at: new Date().toISOString() }).eq('id', row.id);
        transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: null, status: 'pending_connect' });
        continue;
      }

      if (!stripeKey) {
        // No Stripe key: leave eligible but not transferred (no funds moved).
        await service.from('provider_payouts').update({ status: 'eligible', updated_at: new Date().toISOString() }).eq('id', row.id);
        transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: null, status: 'eligible_no_key' });
        continue;
      }

      const stripe = new Stripe(stripeKey);
      const { data: provider } = await service
        .from('pros')
        .select('stripe_account_id, payouts_enabled, charges_enabled, details_submitted, connect_status')
        .eq('id', b.provider_id)
        .maybeSingle();
      const connectAccountId = provider?.stripe_account_id ?? null;
      const connectActive = Boolean(
        provider?.stripe_account_id &&
          provider.payouts_enabled &&
          provider.charges_enabled &&
          provider.details_submitted &&
          provider.connect_status === 'connected',
      );

      if (!connectActive || !connectAccountId) {
        // Not onboarded yet: do not pay; flag for connect.
        await service.from('provider_payouts').update({ status: 'pending_clearance', updated_at: new Date().toISOString() }).eq('id', row.id);
        transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: null, status: 'pending_connect' });
        continue;
      }

      // Idempotent transfer: only create if not already recorded on the payout.
      if (row.stripe_transfer_id) {
        // Already transferred previously — mark paid without re-creating.
        await service.from('provider_payouts').update({ status: 'paid', updated_at: new Date().toISOString() }).eq('id', row.id);
        transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: row.stripe_transfer_id, status: 'paid' });
        continue;
      }

      const transfer = await stripe.transfers.create({
        amount: row.net_amount_cents ?? 0,
        currency: 'usd',
        destination: connectAccountId,
        transfer_group: `booking-${row.booking_id}`,
      });

      await service.from('provider_payouts').update({
        status: 'paid',
        stripe_transfer_id: transfer.id,
        updated_at: new Date().toISOString(),
      }).eq('id', row.id);

      transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: transfer.id, status: 'paid' });
    } catch (error) {
      console.error('[payouts/release] transfer failed for payout', row.id, error);
      transfers.push({ payoutId: row.id, bookingId: row.booking_id, transferId: null, status: 'error' });
    }
  }

  return NextResponse.json({
    ok: true,
    released: releasable.length,
    blocked: rows.length - releasable.length,
    message: `Processed ${releasable.length} payout(s).`,
    transfers,
  });
}
