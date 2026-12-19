import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { runCheckoutOnce, scheduleCheckoutConfig } from '../lib/lifemarket/checkout.ts';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.checkoutTestStripe; } }',
  '@supabase/supabase-js': 'export const createClient = () => globalThis.checkoutTestPublicClient;',
  '@/lib/supabase/commission-rates': 'export const getCommissionRates = async () => { if (globalThis.checkoutTestRateError) throw new Error("rates unavailable"); return { Bronze: 0.18, Silver: 0.16, Gold: 0.15 }; };',
  '@/lib/supabase/env': 'export const getSupabaseEnvironment = () => ({ url: "https://example.test", anonKey: "test-key" });',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.checkoutTestService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy"; export const configuredWebhookSecret = () => "whsec_dummy";',
};
const files = {
  '@/lib/payout': '../lib/payout.ts',
  '@/lib/lifemarket/add-ons': '../lib/lifemarket/add-ons.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in files) return { url: new URL(files[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { POST } = await import('../app/api/checkout/route.ts');

test('effect cleanup before startup does not launch a canceled configuration request', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, signal: options.signal });
    return Response.json({ mode: 'preview', ready: true });
  };
  let resolveResponse;
  const received = new Promise((resolve) => { resolveResponse = resolve; });
  const handleResponse = async (response) => resolveResponse(await response.json());
  const handleError = (error) => { throw error; };
  const firstCleanup = scheduleCheckoutConfig(handleResponse, handleError);
  firstCleanup();
  const secondCleanup = scheduleCheckoutConfig(handleResponse, handleError);
  assert.deepEqual(await received, { mode: 'preview', ready: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/checkout');
  assert.equal(calls[0].signal.aborted, false);
  secondCleanup();
});

test('checkout guard prevents double submission and permits retry after failure', async () => {
  const lock = { current: false };
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  let calls = 0;
  const action = async () => { calls++; await pending; return false; };
  const first = runCheckoutOnce(lock, action);
  await runCheckoutOnce(lock, action);
  assert.equal(calls, 1);
  release();
  await first;
  assert.equal(lock.current, false);
  await assert.rejects(runCheckoutOnce(lock, async () => { throw new Error('failed'); }), /failed/);
  assert.equal(lock.current, false);
  await runCheckoutOnce(lock, async () => { calls++; return true; });
  await runCheckoutOnce(lock, async () => { calls++; return true; });
  assert.equal(calls, 2);
  assert.equal(lock.current, true);
});

test('checkout reports unavailable commission rates instead of using defaults', async (t) => {
  const originalError = console.error;
  t.after(() => {
    console.error = originalError;
    delete globalThis.checkoutTestRateError;
  });
  console.error = () => {};
  globalThis.checkoutTestRateError = true;
  const response = await POST({
    json: async () => ({ providerId: 'sample-1', hourlyRate: 50, hours: 2, addOns: [] }),
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /Commission rates are unavailable/);
});

test('checkout creates one Stripe session per booking and resumes the saved session', async (t) => {
  const oldAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  t.after(() => {
    if (oldAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = oldAppUrl;
  });
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  const booking = {
    id: 'booking-123', code: 'LM-123', customer_id: 'customer-1', provider_id: 'pro-1',
    status: 'pending', payment_status: 'pending', payment_mode: 'stripe',
    selected_package: { hours: 2 }, add_ons: [], total_amount: 105,
    applied_commission_rate: 0.18, preferred_date: '2026-12-20', preferred_time_slot: 'morning',
    stripe_checkout_session_id: null,
  };
  const calls = [];
  globalThis.checkoutTestPublicClient = {
    from(table) {
      assert.equal(table, 'pros');
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() {
          return { data: { hourly_rate: 50, loyalty_tier: 'Bronze', category: 'home-cleaning', full_name: 'Test Pro', custom_addons: [] }, error: null };
        },
      };
    },
  };
  globalThis.checkoutTestService = {
    auth: { getUser: async () => ({ data: { user: { id: 'customer-1', email: 'test@example.test' } }, error: null }) },
    from(table) {
      assert.equal(table, 'bookings');
      let patch;
      return {
        select() { return this; }, eq() { return this; },
        update(value) { patch = value; return this; },
        async maybeSingle() {
          if (patch) {
            booking.stripe_checkout_session_id = patch.stripe_checkout_session_id;
            return { data: { id: booking.id }, error: null };
          }
          return { data: { ...booking }, error: null };
        },
      };
    },
  };
  globalThis.checkoutTestStripe = { checkout: { sessions: {
    async create(params, options) {
      calls.push({ type: 'create', params, options });
      return { id: 'cs_test_1', url: 'https://checkout.example.test/session' };
    },
    async retrieve(id) {
      calls.push({ type: 'retrieve', id });
      return { id, status: 'open', url: 'https://checkout.example.test/session', metadata: { booking_id: booking.id } };
    },
  } } };
  const request = () => ({
    headers: new Headers({ Authorization: 'Bearer test-token' }),
    json: async () => ({ bookingCode: booking.code, providerId: 'pro-1', hourlyRate: 50, hours: 2, addOns: [] }),
  });

  const first = await POST(request());
  const second = await POST(request());
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal((await first.json()).url, (await second.json()).url);
  assert.deepEqual(calls.map((call) => call.type), ['create', 'retrieve']);
  assert.equal(calls[0].options.idempotencyKey, 'booking-checkout-booking-123');
  assert.equal(booking.stripe_checkout_session_id, 'cs_test_1');
});
