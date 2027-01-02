import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { syncCheckoutSession } from '../lib/lifemarket/checkout.ts';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.syncTestStripe; } }',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.syncTestService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy";',
  '@/lib/admin-alerts': 'export const sendAdminAlert = async () => true; export const reportUnconfirmedPayment = async () => {};',
  'server-only': '',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier === '@/lib/checkout-reconciliation') {
      return { url: new URL('../lib/checkout-reconciliation.ts', import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { POST } = await import('../app/api/checkout/sync/route.ts');

function setup(options = {}) {
  const booking = {
    id: 'booking-1', code: 'LM-1', customer_id: 'customer-1', status: 'pending_payment', payment_status: 'pending',
    preferred_date: '2026-12-20', preferred_time_slot: 'morning', total_amount: 105,
    stripe_checkout_session_id: 'cs_test_1', hold_expires_at: '2026-12-20T00:00:00Z', ...options.booking,
  };
  const session = {
    id: 'cs_test_1', mode: 'payment', status: 'complete', livemode: false, payment_status: 'paid',
    currency: 'usd', amount_total: 10500, payment_intent: 'pi_test_1',
    metadata: { booking_id: booking.id, booking_code: booking.code }, ...options.session,
  };
  let updates = 0;
  let retrieves = 0;
  globalThis.syncTestStripe = { checkout: { sessions: {
    async retrieve() {
      retrieves++;
      if (options.stripeError) throw new Error('Stripe unavailable');
      return session;
    },
  } } };
  globalThis.syncTestService = {
    auth: { getUser: async () => ({ data: { user: options.user === null ? null : { id: options.user ?? 'customer-1' } }, error: null }) },
    from(table) {
      assert.equal(table, 'bookings');
      const filters = [];
      let patch;
      return {
        select() { return this; },
        eq(field, value) { filters.push(() => booking[field] === value); return this; },
        in(field, values) { filters.push(() => values.includes(booking[field])); return this; },
        update(value) { patch = value; return this; },
        async maybeSingle() {
          if (!filters.every((filter) => filter())) return { data: null, error: null };
          if (patch) {
            updates++;
            if (options.updateError) return { data: null, error: { code: 'XX000', message: 'update failed' } };
            Object.assign(booking, patch);
            return { data: options.concurrent ? null : { id: booking.id }, error: null };
          }
          return { data: { ...booking }, error: null };
        },
      };
    },
  };
  return { booking, session, getUpdates: () => updates, getRetrieves: () => retrieves };
}

function request(sessionId = 'cs_test_1', token = 'token') {
  return {
    headers: new Headers(token ? { Authorization: `Bearer ${token}` } : {}),
    json: async () => ({ sessionId }),
  };
}

test('paid return confirms the existing booking once and is idempotent', async () => {
  const state = setup();
  for (let i = 0; i < 2; i++) {
    const response = await POST(request());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'paid' });
  }
  assert.equal(state.getUpdates(), 1);
  assert.equal(state.booking.status, 'confirmed');
  assert.equal(state.booking.payment_status, 'paid');
  assert.equal(state.booking.hold_expires_at, null);
  assert.equal(state.booking.payment_mode, 'stripe_test');
  assert.equal(state.booking.accepted_date, '2026-12-20');
  assert.equal(state.booking.stripe_payment_intent_id, 'pi_test_1');
});

test('booking ID or code resolves the linked checkout, and both must agree when present', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const metadata of [{ booking_id: 'booking-1' }, { booking_code: 'LM-1' }]) {
    const state = setup({ session: { metadata } });
    assert.equal((await POST(request())).status, 200);
    assert.equal(state.booking.status, 'confirmed');
    assert.equal(state.booking.hold_expires_at, null);
  }
  for (const metadata of [
    { booking_id: 'booking-1', booking_code: 'LM-wrong' },
    { booking_id: 'booking-1', booking_code: '' },
    { booking_id: 'wrong', booking_code: 'LM-1' },
    { booking_code: 'LM-wrong' },
  ]) {
    const state = setup({ session: { metadata } });
    const response = await POST(request());
    assert.ok([400, 404, 409].includes(response.status));
    assert.equal(state.getUpdates(), 0);
    assert.equal(state.booking.status, 'pending_payment');
  }
});

test('already paid bookings clear stale holds once without reverting completed status', async () => {
  for (const status of ['confirmed', 'completed']) {
    const state = setup({ booking: { status, payment_status: 'paid' } });
    assert.equal((await POST(request())).status, 200);
    assert.equal(state.booking.status, status);
    assert.equal(state.booking.hold_expires_at, null);
    assert.equal((await POST(request())).status, 200);
    assert.equal(state.getUpdates(), 1);
  }
  const simultaneous = setup({ booking: { status: 'confirmed', payment_status: 'paid' } });
  const responses = await Promise.all([POST(request()), POST(request())]);
  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(simultaneous.getUpdates(), 1);
});

test('concurrent reconciliation and partially paid pending rows are handled idempotently', async () => {
  const simultaneous = setup();
  const responses = await Promise.all([POST(request()), POST(request())]);
  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(simultaneous.getUpdates(), 1);
  const concurrent = setup({ concurrent: true });
  assert.equal((await POST(request())).status, 200);
  assert.equal(concurrent.booking.status, 'confirmed');
  const partial = setup({ booking: { payment_status: 'paid' } });
  assert.equal((await POST(request())).status, 200);
  assert.equal(partial.booking.status, 'confirmed');
});

test('unpaid or incomplete sessions remain pending and expired sessions cannot confirm', async (t) => {
  t.mock.method(console, 'error', () => {});
  for (const session of [
    { payment_status: 'unpaid' },
    { status: 'open' },
  ]) {
    const state = setup({ session });
    const response = await POST(request());
    assert.equal(response.status, 202);
    assert.deepEqual(await response.json(), { status: 'pending' });
    assert.equal(state.getUpdates(), 0);
  }
  const state = setup({ session: { status: 'expired', payment_status: 'unpaid' } });
  assert.equal((await POST(request())).status, 409);
  assert.equal(state.getUpdates(), 0);
});

test('authentication, ownership, session, amount and environment are verified', async (t) => {
  t.mock.method(console, 'error', () => {});
  let state = setup();
  assert.equal((await POST(request('cs_test_1', null))).status, 401);
  assert.equal((await POST(request('not-a-session'))).status, 400);
  assert.equal(state.getRetrieves(), 0);
  state = setup({ user: 'someone-else' });
  assert.equal((await POST(request())).status, 404);
  assert.equal(state.getUpdates(), 0);
  for (const options of [
    { session: { amount_total: 10499 } },
    { session: { currency: 'eur' } },
    { session: { metadata: {} } },
    { session: { mode: 'setup' } },
    { session: { livemode: true } },
    { session: { id: 'cs_test_other' } },
    { booking: { stripe_checkout_session_id: 'cs_test_other' } },
    { booking: { status: 'cancelled' } },
  ]) {
    state = setup(options);
    const response = await POST(request());
    assert.ok(response.status === 400 || response.status === 409);
    assert.equal(state.getUpdates(), 0);
  }
});

test('Stripe and database failures remain explicit and do not mark the booking paid', async (t) => {
  t.mock.method(console, 'error', () => {});
  let state = setup({ stripeError: true });
  assert.equal((await POST(request())).status, 502);
  assert.equal(state.booking.payment_status, 'pending');
  state = setup({ updateError: true });
  assert.equal((await POST(request())).status, 503);
  assert.equal(state.booking.payment_status, 'pending');
});

test('checkout return client submits the session and surfaces verification errors', async (t) => {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options });
    return calls.length === 1 ? Response.json({ status: 'paid' }) : Response.json({ error: 'Please retry.' }, { status: 503 });
  });
  const controller = new AbortController();
  assert.equal(await syncCheckoutSession('cs_test_1', 'token', controller.signal), 'paid');
  assert.equal(calls[0].url, '/api/checkout/sync');
  assert.equal(calls[0].options.headers.Authorization, 'Bearer token');
  assert.deepEqual(JSON.parse(calls[0].options.body), { sessionId: 'cs_test_1' });
  await assert.rejects(syncCheckoutSession('cs_test_1', 'token', controller.signal), /Please retry/);
});
