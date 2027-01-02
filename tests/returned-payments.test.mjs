import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { bookingWorld, ID } from './helpers/booking-fakes.mjs';

// No real Stripe, Supabase or email is used anywhere in this file.
process.env.ADMIN_ALERT_EMAIL = 'alerts@example.test';
const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.moneyStripe; } }',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.moneyService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy"; export const configuredWebhookSecret = () => "whsec_dummy";',
  '@/lib/email': 'export const sendEmail = async (message) => { globalThis.moneyEmails.push(message); return { ok: !globalThis.moneyEmailDown }; };',
  '@/lib/lifemarket/payment-emails': 'export const sendPaymentConfirmationEmails = async () => {};',
  'server-only': '',
};
const sources = [
  'admin-alerts', 'booking-holds', 'cancellation-refunds', 'checkout-reconciliation', 'payout-release',
  'returned-payments', 'lifemarket/admin-refunds', 'lifemarket/availability', 'lifemarket/cancellation',
  'lifemarket/disputes',
];
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    const source = sources.find((name) => specifier === `@/lib/${name}`);
    if (source) return { url: new URL(`../lib/${source}.ts`, import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { POST: cancelRoute } = await import('../app/api/bookings/cancel/route.ts');
const { POST: webhook } = await import('../app/api/stripe/webhook/route.ts');
const { releaseDuePayouts } = await import('../lib/payout-release.ts');
const { syncReturnedMoney } = await import('../lib/returned-payments.ts');
const { reconcileCheckoutSession } = await import('../lib/checkout-reconciliation.ts');
const { cleanupBookingHolds } = await import('../lib/booking-holds.ts');

// The appointment in the fake world starts 2027-01-10 08:00 in Los Angeles.
const LATE = '2027-01-09T20:00:00Z';
const AFTER = new Date('2027-01-20T20:00:00Z');

function setup(t, changes = {}) {
  t.mock.method(console, 'error', () => {});
  const world = bookingWorld({
    stripe_checkout_session_id: 'cs_1', commission_amount: 20, original_commission_amount: null, ...changes,
  });
  Object.assign(world.tables.pros[0], { stripe_account_id: 'acct_1' });
  world.disputes = [];
  world.transfers = [];
  const charge = () => ({
    id: 'ch_1', payment_intent: 'pi_1', status: 'succeeded', livemode: false,
    disputed: world.disputes.length > 0,
    refunded: false,
    amount_refunded: world.refunds.filter((refund) => refund.status === 'succeeded')
      .reduce((sum, refund) => sum + refund.amount, 0),
  });
  Object.assign(world.stripe, {
    charges: { retrieve: async () => charge() },
    disputes: {
      list: () => Object.assign((async function* () { yield* world.disputes; })(),
        { then: (resolve) => resolve({ data: world.disputes }) }),
    },
    accounts: {
      retrieve: async () => ({ metadata: { pros_id: 'pro-1' }, capabilities: { transfers: 'active' }, payouts_enabled: true }),
    },
    transfers: {
      list: () => (async function* () { yield* world.transfers; })(),
      create: async (params) => {
        const transfer = { id: `tr_${world.transfers.length + 1}`, reversed: false, ...params };
        world.transfers.push(transfer);
        return transfer;
      },
    },
  });
  world.stripe.checkout.sessions.retrieve = async () => ({
    id: 'cs_1', livemode: false, payment_status: 'paid', currency: 'usd', amount_total: 10000,
    metadata: { booking_id: ID },
    payment_intent: { id: 'pi_1', status: 'succeeded', latest_charge: charge() },
  });
  // A refund made by hand in the Stripe dashboard carries no LifeCrew metadata.
  world.dashboardRefund = (amount) => {
    const refund = { id: `re_dash_${world.refunds.length + 1}`, amount, status: 'succeeded', charge: 'ch_1', payment_intent: 'pi_1', metadata: {} };
    world.refunds.push(refund);
    return refund;
  };
  globalThis.moneyService = world.service;
  globalThis.moneyStripe = world.stripe;
  globalThis.moneyEmails = [];
  globalThis.moneyEmailDown = false;
  return world;
}

const sync = (world, notify = null) => syncReturnedMoney(world.stripe, world.service, 'ch_1', notify);

async function lateCancel(t, world) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(LATE) });
  const call = () => cancelRoute({
    headers: new Headers({ authorization: 'Bearer customer' }),
    json: async () => ({ bookingId: ID, role: 'customer', expectedRefundCents: 7500 }),
  });
  assert.equal((await call()).status, 200);
  const [share] = world.tables.provider_payouts;
  assert.equal(share.status, 'on_hold');
  assert.equal(share.net_amount_cents, 2000);
  // Columns the database fills by itself.
  Object.assign(share, { id: 'payout-1', stripe_transfer_id: null, available_at: '2027-01-09T00:00:00.000Z', updated_at: '2027-01-09T00:00:00.000Z' });
  return { call, share };
}

for (const paidByHand of [false, true]) {
  test(`a cancelled booking is never paid twice (manual share ${paidByHand ? 'already paid' : 'waiting'})`, async (t) => {
    const world = setup(t);
    const { call, share } = await lateCancel(t, world);
    if (paidByHand) share.status = 'paid_out';
    const expected = share.status;

    // The cancellation's own refund event, a dashboard refund, a dispute that
    // is won, and a repeated cancel request: none may open an automatic payout.
    await sync(world, 'refund');
    world.dashboardRefund(500);
    await sync(world, 'refund');
    world.disputes.push({ id: 'dp_1', status: 'won', amount: 2000 });
    await sync(world, 'dispute');
    await call();

    assert.deepEqual(await releaseDuePayouts(world.service, world.stripe, AFTER), []);
    assert.equal(world.transfers.length, 0);
    assert.equal(world.tables.provider_payouts.length, 1);
    assert.equal(share.status, expected);
  });
}

test('a cancelled booking with a leftover automatic payout row is not paid', async (t) => {
  const world = setup(t);
  const { share } = await lateCancel(t, world);
  // The worst case: a full automatic row is still open and the booking was set
  // back to completed by hand. The $75 is refunded, so the partial-refund rule
  // alone would send the Pro's $20 on top of the payment made by hand.
  Object.assign(share, { status: 'pending_clearance', net_amount_cents: 8000 });
  world.booking.status = 'completed';
  const [result] = await releaseDuePayouts(world.service, world.stripe, AFTER);
  assert.equal(result.outcome, 'skipped');
  assert.match(result.reason, /cancelled/);
  assert.equal(world.transfers.length, 0);
});

test('a cancellation refund alone does not email the admin, a later outside refund does', async (t) => {
  const world = setup(t);
  await lateCancel(t, world);
  await sync(world, 'refund');
  assert.equal(globalThis.moneyEmails.length, 0);
  world.dashboardRefund(500);
  await sync(world, 'refund');
  assert.match(globalThis.moneyEmails[0].text, /Do not pay it until you have checked/);
  assert.equal(world.booking.refunded_amount, 80);
});

test('a dashboard refund is recorded, and undone if it later fails', async (t) => {
  const world = setup(t);
  const refund = world.dashboardRefund(2500);
  await sync(world);
  await sync(world);
  assert.equal(world.booking.refunded_amount, 25);
  assert.equal(world.booking.payment_status, 'paid');
  assert.equal(world.booking.commission_amount, 15);
  assert.equal(world.booking.original_commission_amount, 20);

  refund.status = 'failed';
  await sync(world);
  assert.equal(world.booking.refunded_amount, 0);
  assert.equal(world.booking.commission_amount, 20);

  world.dashboardRefund(10000);
  await sync(world);
  assert.equal(world.booking.payment_status, 'refunded');
  assert.equal(world.booking.commission_amount, 0);
  assert.equal(world.tables.provider_payouts.length, 0);
});

test('a refund started by the app is left to the code that started it', async (t) => {
  const world = setup(t);
  world.refunds.push({ amount: 2500, status: 'succeeded', metadata: { admin_refund_operation_id: 'op-1' } });
  await sync(world);
  assert.equal(world.booking.refunded_amount, 0);
});

test('the admin is emailed about a refund after the Pro was paid, and a failed email is retried', async (t) => {
  const world = setup(t, { status: 'completed' });
  world.tables.provider_payouts.push({ booking_id: ID, status: 'paid_out', stripe_transfer_id: 'tr_9' });
  world.dashboardRefund(2500);
  globalThis.moneyEmailDown = true;
  await assert.rejects(sync(world, 'refund'), /email/);
  globalThis.moneyEmailDown = false;
  await sync(world, 'refund');
  const [first, second] = globalThis.moneyEmails;
  assert.match(second.text, /ALREADY PAID/);
  // The same alert has the same key, so Resend delivers it once.
  assert.equal(first.idempotencyKey, second.idempotencyKey);
});

test('a bank dispute is recorded from open to won or lost', async (t) => {
  const world = setup(t, { status: 'completed' });
  const dispute = { id: 'dp_1', status: 'needs_response', amount: 10000, evidence_details: { due_by: 1800000000 } };
  world.disputes.push(dispute);
  await sync(world, 'dispute');
  assert.equal(world.booking.dispute_status, 'opened');
  assert.equal(world.booking.refunded_amount, 0);
  assert.match(globalThis.moneyEmails[0].subject, /dispute opened: LM-1/);

  dispute.status = 'won';
  await sync(world, 'dispute');
  assert.equal(world.booking.dispute_status, 'resolved');
  assert.equal(globalThis.moneyEmails.length, 1);

  dispute.status = 'lost';
  await sync(world, 'dispute');
  assert.equal(world.booking.dispute_status, 'refunded');
  assert.equal(world.booking.payment_status, 'refunded');
  assert.equal(world.booking.refunded_amount, 100);
  assert.match(globalThis.moneyEmails[1].subject, /dispute lost/);
});

test('the webhook handles dispute and dashboard refund events', async (t) => {
  const world = setup(t);
  const refund = world.dashboardRefund(2500);
  world.stripe.refunds.retrieve = async () => refund;
  const send = (type, object) => {
    world.stripe.webhooks = { constructEventAsync: async () => ({ type, livemode: false, data: { object } }) };
    return webhook({ headers: new Headers({ 'stripe-signature': 'test' }), text: async () => '' });
  };
  assert.equal((await send('refund.created', refund)).status, 200);
  assert.equal(world.booking.refunded_amount, 25);

  world.disputes.push({ id: 'dp_1', status: 'needs_response', amount: 7500 });
  assert.equal((await send('charge.dispute.created', { id: 'dp_1', charge: 'ch_1' })).status, 200);
  assert.equal(world.booking.dispute_status, 'opened');
  globalThis.moneyEmailDown = true;
  assert.equal((await send('charge.dispute.created', { id: 'dp_1', charge: 'ch_1' })).status, 503);
});

const paidSession = {
  id: 'cs_1', mode: 'payment', status: 'complete', livemode: false, payment_status: 'paid', currency: 'usd',
  amount_total: 10000, payment_intent: 'pi_1', metadata: { booking_id: ID, booking_code: 'LM-1' },
};
const released = { status: 'cancelled', payment_status: 'pending' };

test('a payment for a released booking emails the admin, on the webhook and on the customer return', async (t) => {
  const world = setup(t, released);
  assert.equal((await reconcileCheckoutSession(world.service, paidSession)).status, 409);
  assert.equal((await reconcileCheckoutSession(world.service, paidSession, 'customer')).status, 409);
  const [first, second] = globalThis.moneyEmails;
  assert.match(first.subject, /not confirmed: LM-1/);
  assert.match(first.text, /\$100\.00/);
  assert.equal(first.idempotencyKey, second.idempotencyKey);
});

test('no lost-payment email for someone else\'s checkout, or a payment recorded and later refunded', async (t) => {
  const other = setup(t, released);
  assert.equal((await reconcileCheckoutSession(other.service, paidSession, 'stranger')).status, 404);
  assert.equal(globalThis.moneyEmails.length, 0);
  const refunded = setup(t, { status: 'cancelled', payment_status: 'refunded' });
  assert.equal((await reconcileCheckoutSession(refunded.service, paidSession)).status, 409);
  assert.equal(globalThis.moneyEmails.length, 0);
});

test('a database error is reported only after an hour of retries', async (t) => {
  const world = setup(t);
  globalThis.moneyService = { from() {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: null, error: { message: 'down' } }) };
    return query;
  } };
  const send = (ageSeconds) => {
    world.stripe.webhooks = { constructEventAsync: async () => ({
      type: 'checkout.session.completed', livemode: false, created: Date.now() / 1000 - ageSeconds,
      data: { object: paidSession },
    }) };
    return webhook({ headers: new Headers({ 'stripe-signature': 'test' }), text: async () => '' });
  };
  assert.equal((await send(60)).status, 503);
  assert.equal(globalThis.moneyEmails.length, 0);
  assert.equal((await send(2 * 60 * 60)).status, 503);
  assert.equal(globalThis.moneyEmails.length, 1);
});

test('the hold cleanup reports a paid checkout the webhook never confirmed', async (t) => {
  const world = setup(t, {
    status: 'pending_payment', payment_status: 'pending', hold_expires_at: '2020-01-01T00:00:00.000Z',
  });
  world.stripe.checkout.sessions.retrieve = async () => paidSession;
  assert.equal((await cleanupBookingHolds(world.service, world.stripe)).failures, 1);
  assert.equal(world.booking.status, 'pending_payment');
  assert.equal(globalThis.moneyEmails.length, 1);
});
