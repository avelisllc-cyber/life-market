import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.holdTestStripe; } }',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.holdTestService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy";',
  '@/lib/booking-cron': 'export const configuredBookingCronSecret = () => globalThis.holdTestNoSecret ? null : "test-secret";',
  '@/lib/admin-alerts': 'export const sendAdminAlert = async () => true; export const reportUnconfirmedPayment = async () => {};',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier === '@/lib/booking-holds') return { url: new URL('../lib/booking-holds.ts', import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { POST } = await import('../app/api/bookings/expire-holds/route.ts');
const { cleanupBookingHolds } = await import('../lib/booking-holds.ts');

test('development cleanup limits the database query to the scheduled booking', async () => {
  const filters = [];
  const builder = {
    select() { return this; }, eq(field, value) { filters.push([field, value]); return this; },
    lte() { return this; }, or() { return this; }, order() { return this; }, limit() { return this; },
    then(resolve) { resolve({ data: [], error: null }); },
  };
  assert.deepEqual(await cleanupBookingHolds({ from: () => builder }, {}, 'dev-booking'), { processed: 0, failures: 0 });
  assert.ok(filters.some(([field, value]) => field === 'id' && value === 'dev-booking'));
});

test('expired holds release only after Stripe confirms session expiration', async () => {
  for (const scenario of ['no-session', 'open', 'failure', 'complete', 'recover']) {
    const calls = [];
    const booking = {
      id: 'booking-1', status: 'pending_payment', payment_status: 'pending',
      stripe_checkout_session_id: ['open', 'failure', 'complete'].includes(scenario) ? 'cs_1' : null,
      checkout_parameters: scenario === 'recover' ? { mode: 'payment' } : null,
      checkout_started_at: new Date().toISOString(),
    };
    globalThis.holdTestService = {
      from() {
        let patch;
        const builder = {
          select() { return this; }, eq() { return this; }, lte() { return this; }, or() { return this; },
          order() { return this; }, limit() { return this; },
          update(value) { patch = value; return this; },
          async maybeSingle() {
            if (patch) {
              Object.assign(booking, patch);
              calls.push(patch.stripe_checkout_session_id ? 'link' : 'claim');
            }
            return { data: { ...booking }, error: null };
          },
          then(resolve) {
            if (patch) {
              Object.assign(booking, patch);
              calls.push('cancel');
              resolve({ error: null });
            } else resolve({ data: [{ id: booking.id }], error: null });
          },
        };
        return builder;
      },
    };
    globalThis.holdTestStripe = { checkout: { sessions: {
      async retrieve() { calls.push('retrieve'); return { id: 'cs_1', status: scenario === 'complete' ? 'complete' : 'open' }; },
      async create(params, options) {
        calls.push('recover');
        assert.deepEqual(params, { mode: 'payment' });
        assert.equal(options.idempotencyKey, 'booking-checkout-booking-1');
        return { id: 'cs_1', status: 'open' };
      },
      async expire() {
        calls.push('expire');
        if (scenario === 'failure') throw new Error('Stripe unavailable');
        return { id: 'cs_1', status: 'expired' };
      },
    } } };
    const oldError = console.error;
    console.error = () => {};
    let response;
    try {
      response = await POST({ headers: new Headers({ Authorization: 'Bearer test-secret' }) });
    } finally {
      console.error = oldError;
    }
    if (scenario === 'failure' || scenario === 'complete') {
      assert.equal(response.status, 503);
      assert.equal(booking.status, 'pending_payment');
      assert.equal(calls.includes('cancel'), false);
    } else {
      assert.equal(response.status, 200);
      assert.equal(booking.status, 'cancelled');
      if (scenario !== 'no-session') assert.ok(calls.indexOf('expire') < calls.indexOf('cancel'));
      if (scenario === 'recover') assert.deepEqual(calls, ['claim', 'recover', 'link', 'expire', 'cancel']);
    }
  }
});

test('hold cleanup rejects an invalid secret before touching the database', async () => {
  globalThis.holdTestService = { from() { throw new Error('unexpected database access'); } };
  const response = await POST({ headers: new Headers({ Authorization: 'Bearer incorrect' }) });
  assert.equal(response.status, 401);
  globalThis.holdTestNoSecret = true;
  try {
    const missingSecret = await POST({ headers: new Headers() });
    assert.equal(missingSecret.status, 401);
  } finally {
    delete globalThis.holdTestNoSecret;
  }
});
