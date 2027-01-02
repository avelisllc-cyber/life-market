import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// No real Stripe or Supabase is used anywhere in this file.
const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.payoutStripe; } }',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.payoutService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => globalThis.payoutStripeKey;',
};
const sources = {
  '@/lib/booking-cron': '../lib/booking-cron.ts',
  '@/lib/payout-release': '../lib/payout-release.ts',
  '@/lib/lifemarket/availability': '../lib/lifemarket/availability.ts',
  '@/lib/lifemarket/disputes': '../lib/lifemarket/disputes.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in sources) return { url: new URL(sources[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { releaseDuePayouts } = await import('../lib/payout-release.ts');
const { POST } = await import('../app/api/payouts/release/route.ts');

const NOW = new Date('2027-01-10T20:00:00Z');

function fakeService(tables, failures = {}) {
  const from = (table) => {
    const filters = [];
    let patch = null;
    let single = false;
    let max = Infinity;
    const run = () => {
      if (patch && failures[table]?.(patch)) return { data: null, error: { message: 'write failed' } };
      const rows = (tables[table] ?? []).filter((row) => filters.every((filter) => filter(row))).slice(0, max);
      if (patch) rows.forEach((row) => Object.assign(row, patch));
      const copy = rows.map((row) => ({ ...row }));
      return { data: single ? copy[0] ?? null : copy, error: null };
    };
    const query = {
      select: () => query,
      order: () => query,
      update: (values) => { patch = values; return query; },
      eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
      is: (key, value) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      in: (key, values) => { filters.push((row) => values.includes(row[key])); return query; },
      lte: (key, value) => { filters.push((row) => row[key] <= value); return query; },
      limit: (count) => { max = count; return query; },
      maybeSingle: () => { single = true; return query; },
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    };
    return query;
  };
  return { from };
}

// A paid, completed booking that should be paid out exactly once.
function world() {
  const tables = {
    provider_payouts: [{
      id: 'payout-1', booking_id: 'booking-1', provider_id: 'pro-1', status: 'pending_clearance',
      net_amount_cents: 8000, stripe_transfer_id: null,
      available_at: '2027-01-09T00:00:00.000Z', updated_at: '2027-01-07T00:00:00.000Z',
    }],
    bookings: [{
      id: 'booking-1', status: 'completed', payment_status: 'paid', provider_id: 'pro-1', pro_id: null,
      total_amount: 100, pro_payout: 80, refunded_amount: 0, dispute_status: null, payout_status: 'eligible',
      stripe_checkout_session_id: 'cs_1', stripe_payment_intent_id: 'pi_1',
      service_date: '2027-01-05', preferred_date: '2027-01-05', accepted_date: '2027-01-05',
    }],
    pros: [{ id: 'pro-1', stripe_account_id: 'acct_1' }],
    disputes: [],
  };
  const charge = { id: 'ch_1', status: 'succeeded', refunded: false, amount_refunded: 0, disputed: false };
  const session = {
    id: 'cs_1', livemode: false, payment_status: 'paid', currency: 'usd', amount_total: 10000,
    metadata: { booking_id: 'booking-1' },
    payment_intent: { id: 'pi_1', status: 'succeeded', latest_charge: charge },
  };
  const account = { id: 'acct_1', metadata: { pros_id: 'pro-1' }, capabilities: { transfers: 'active' }, payouts_enabled: true };
  const transfers = [];
  const created = [];
  const bankDisputes = [];
  const stripe = {
    accounts: { retrieve: async () => account },
    disputes: { list: async () => ({ data: bankDisputes }) },
    checkout: { sessions: { retrieve: async () => session } },
    transfers: {
      list: ({ destination }) => (async function* () {
        yield* transfers.filter((transfer) => transfer.destination === destination);
      })(),
      // Deliberately ignores the idempotency key, so these tests show that the
      // code itself does not send twice.
      create: async (params, options) => {
        created.push({ params, options });
        const transfer = { id: `tr_${created.length}`, reversed: false, ...params };
        transfers.push(transfer);
        return transfer;
      },
    },
  };
  return {
    tables, stripe, session, charge, account, transfers, created, bankDisputes,
    booking: tables.bookings[0], row: tables.provider_payouts[0],
  };
}

const run = (w, service = fakeService(w.tables), now = NOW) => releaseDuePayouts(service, w.stripe, now);

test('a paid, completed booking is paid once', async () => {
  const w = world();
  const [result] = await run(w);
  assert.equal(result.outcome, 'paid');
  assert.deepEqual(w.created, [{
    params: {
      amount: 8000, currency: 'usd', destination: 'acct_1', source_transaction: 'ch_1',
      metadata: { booking_id: 'booking-1', payout_id: 'payout-1' },
    },
    options: { idempotencyKey: 'payout-booking-1' },
  }]);
  assert.equal(w.row.status, 'paid_out');
  assert.equal(w.row.stripe_transfer_id, 'tr_1');
  assert.equal(w.booking.payout_status, 'paid');

  assert.deepEqual(await run(w), []);
  assert.equal(w.created.length, 1);
});

const refusals = {
  'unpaid booking': (w) => { w.booking.payment_status = 'pending'; },
  'test-completed booking that never paid': (w) => { w.booking.payment_status = 'test_completed'; },
  'booking marked paid but Stripe says unpaid': (w) => { w.session.payment_status = 'unpaid'; },
  'booking without a Stripe payment': (w) => { w.booking.stripe_checkout_session_id = null; },
  'checkout of another booking': (w) => { w.session.metadata.booking_id = 'booking-2'; },
  'another payment intent': (w) => { w.booking.stripe_payment_intent_id = 'pi_other'; },
  'paid amount differs': (w) => { w.session.amount_total = 5000; },
  'live checkout': (w) => { w.session.livemode = true; },
  'refund recorded but not in Stripe': (w) => { w.booking.refunded_amount = 5; },
  'fully refunded': (w) => { w.booking.refunded_amount = 100; w.charge.amount_refunded = 10000; },
  'cancellation fee on the booking': (w) => { w.booking.cancellation_fee = 25; },
  'cancelled by someone': (w) => { w.booking.cancelled_by = 'customer'; },
  'refund made in Stripe': (w) => { w.charge.amount_refunded = 500; },
  'bank chargeback': (w) => { w.charge.disputed = true; },
  'lost bank dispute': (w) => { w.charge.disputed = true; w.bankDisputes.push({ status: 'lost' }); },
  'open dispute': (w) => { w.tables.disputes.push({ id: 'd1', booking_id: 'booking-1', status: 'Submitted' }); },
  'booking dispute flag': (w) => { w.booking.dispute_status = 'opened'; },
  'admin hold': (w) => { w.booking.payout_status = 'held'; },
  'job not completed': (w) => { w.booking.status = 'pending_confirmation'; },
  'service date in the future': (w) => { w.booking.preferred_date = '2027-01-20'; },
  'other Pro on the booking': (w) => { w.booking.provider_id = 'pro-2'; },
  'Pro not connected': (w) => { w.tables.pros[0].stripe_account_id = null; },
  'account of another Pro': (w) => { w.account.metadata.pros_id = 'pro-2'; },
  'account cannot receive transfers': (w) => { w.account.capabilities.transfers = 'inactive'; },
  'payout larger than the booking share': (w) => { w.row.net_amount_cents = 9000; },
  'payout larger than the payment': (w) => { w.row.net_amount_cents = 20000; w.booking.pro_payout = 200; },
};

for (const [name, change] of Object.entries(refusals)) {
  test(`no money is sent: ${name}`, async () => {
    const w = world();
    change(w);
    const [result] = await run(w);
    assert.equal(result.outcome, 'skipped', result.reason);
    assert.equal(w.created.length, 0);
    assert.equal(w.row.status, 'pending_clearance');
  });
}

test('after a partial refund the Pro gets the same share of what is left', async () => {
  const w = world();
  w.booking.refunded_amount = 20;
  w.charge.amount_refunded = 2000;
  const [result] = await run(w);
  assert.equal(result.outcome, 'paid', result.reason);
  assert.equal(w.created[0].params.amount, 6400);
  assert.equal(w.row.net_amount_cents, 6400);
});

test('a won bank dispute does not block the payout for good', async () => {
  const w = world();
  w.charge.disputed = true;
  w.booking.dispute_status = 'resolved';
  w.bankDisputes.push({ status: 'won' });
  assert.equal((await run(w))[0].outcome, 'paid');
});

test('a payout that is not yet due or already on hold is not picked up', async () => {
  const early = world();
  early.row.available_at = '2027-02-01T00:00:00.000Z';
  assert.deepEqual(await run(early), []);
  const held = world();
  held.row.status = 'on_hold';
  assert.deepEqual(await run(held), []);
});

test('a transfer that was sent but not saved is recorded later, not resent', async (t) => {
  t.mock.method(console, 'error', () => {});
  const w = world();
  const failing = fakeService(w.tables, { provider_payouts: (patch) => patch.status === 'paid_out' });
  const [first] = await run(w, failing);
  assert.equal(first.outcome, 'error');
  assert.equal(w.row.stripe_transfer_id, null);

  // Even a refund recorded in between must not lose track of the sent money.
  w.booking.refunded_amount = 100;
  const [second] = await run(w);
  assert.equal(second.outcome, 'paid');
  assert.equal(w.row.stripe_transfer_id, 'tr_1');
  assert.equal(w.created.length, 1);
});

test('a transfer made by the earlier code is recognised, and a reversed one is not resent', async () => {
  const old = world();
  old.transfers.push({ id: 'tr_old', destination: 'acct_1', transfer_group: 'booking-booking-1', reversed: false, metadata: {} });
  const [found] = await run(old);
  assert.equal(found.outcome, 'paid');
  assert.equal(old.row.stripe_transfer_id, 'tr_old');
  assert.equal(old.created.length, 0);

  const reversed = world();
  reversed.transfers.push({ id: 'tr_rev', destination: 'acct_1', reversed: true, metadata: { booking_id: 'booking-1' } });
  const [skipped] = await run(reversed);
  assert.equal(skipped.outcome, 'skipped');
  assert.equal(reversed.created.length, 0);
});

test('two runs at the same time send one transfer', async () => {
  const w = world();
  const service = fakeService(w.tables);
  const [[first], [second]] = await Promise.all([run(w, service), run(w, service)]);
  assert.deepEqual([first.outcome, second.outcome].sort(), ['paid', 'skipped']);
  assert.equal(w.created.length, 1);
});

test('a running claim is left alone and an abandoned one is picked up again', async () => {
  const w = world();
  w.row.status = 'available';
  w.row.updated_at = new Date(NOW.getTime() - 60_000).toISOString();
  assert.equal((await run(w))[0].outcome, 'skipped');
  assert.equal(w.created.length, 0);
  assert.equal(w.row.status, 'available');

  w.row.updated_at = new Date(NOW.getTime() - 20 * 60_000).toISOString();
  assert.equal((await run(w))[0].outcome, 'paid');
  assert.equal(w.created.length, 1);
});

test('the release route needs its own secret and a Stripe test key', async () => {
  const secret = 'p'.repeat(40);
  const serviceKey = 's'.repeat(40);
  const saved = { ...process.env };
  const call = async (token) => (await POST({ headers: new Headers(token ? { authorization: `Bearer ${token}` } : {}) })).status;
  const w = world();
  w.row.available_at = '2020-01-01T00:00:00.000Z';
  w.booking.service_date = w.booking.preferred_date = w.booking.accepted_date = '2020-01-01';
  globalThis.payoutService = fakeService(w.tables);
  globalThis.payoutStripe = w.stripe;
  globalThis.payoutStripeKey = 'sk_test_dummy';
  try {
    process.env.SUPABASE_SERVICE_ROLE_KEY = serviceKey;
    process.env.BOOKING_CRON_SECRET = 'b'.repeat(40);
    delete process.env.PAYOUT_CRON_SECRET;
    assert.equal(await call(serviceKey), 401, 'service key without a payout secret');
    process.env.PAYOUT_CRON_SECRET = serviceKey;
    assert.equal(await call(serviceKey), 401, 'payout secret must differ from the service key');
    process.env.PAYOUT_CRON_SECRET = secret;
    assert.equal(await call(), 401);
    assert.equal(await call(serviceKey), 401);
    assert.equal(await call('b'.repeat(40)), 401);
    for (const key of ['sk_live_dummy', null]) {
      globalThis.payoutStripeKey = key;
      assert.equal(await call(secret), 503);
    }
    assert.equal(w.created.length, 0);
    globalThis.payoutStripeKey = 'sk_test_dummy';
    assert.equal(await call(secret), 200);
    assert.equal(w.created.length, 1);
  } finally {
    process.env = saved;
  }
});
