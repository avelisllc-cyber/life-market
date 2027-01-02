import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { losAngelesToday } from '../lib/lifemarket/availability.ts';
import { checkoutConfigState, runCheckoutOnce, scheduleCheckoutConfig } from '../lib/lifemarket/checkout.ts';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.checkoutTestStripe; } }',
  '@supabase/supabase-js': 'export const createClient = () => globalThis.checkoutTestPublicClient;',
  '@/lib/supabase/commission-rates': 'export const getCommissionRates = async () => { if (globalThis.checkoutTestRateError) throw new Error("rates unavailable"); return { Bronze: 0.18, Silver: 0.16, Gold: 0.15 }; };',
  '@/lib/supabase/env': 'export const getSupabaseEnvironment = () => ({ url: "https://example.test", anonKey: "test-key" });',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.checkoutTestService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy"; export const configuredWebhookSecret = () => "whsec_dummy";',
  '@/lib/booking-cron': 'export const developmentHoldCleanupEnabled = () => Boolean(globalThis.checkoutTestDevelopment); export const scheduleDevelopmentHoldCleanup = (id, expires, cleanup) => { globalThis.checkoutTestScheduled = { id, expires, cleanup }; };',
  '@/lib/checkout-readiness': 'export const checkoutReadiness = () => globalThis.checkoutTestReadiness ?? ({ ready: true });',
  '@/lib/booking-holds': 'export const cleanupBookingHolds = async () => ({ processed: 0, failures: 0 });',
  '@/lib/admin-alerts': 'export const sendAdminAlert = async () => true; export const reportUnconfirmedPayment = async () => {};',
  'server-only': 'export {};',
};
const files = {
  '@/lib/payout': '../lib/payout.ts',
  '@/lib/booking-limits': '../lib/booking-limits.ts',
  '@/lib/lifemarket/availability': '../lib/lifemarket/availability.ts',
  '@/lib/lifemarket/add-ons': '../lib/lifemarket/add-ons.ts',
  '@/lib/lifemarket/legal': '../lib/lifemarket/legal.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in files) return { url: new URL(files[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const futureDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const { POST } = await import('../app/api/checkout/route.ts');
const { POST: reserve } = await import('../app/api/bookings/route.ts');
const { reconcileCheckoutSession } = await import('../lib/checkout-reconciliation.ts');

test('checkout readiness becomes a warning state without throwing or enabling payments', () => {
  const unavailable = checkoutConfigState({ ready: false, mode: 'stripe', error: 'Missing STRIPE_WEBHOOK_SECRET' }, true);
  assert.equal(unavailable.mode, 'error');
  assert.equal(unavailable.error, 'Missing STRIPE_WEBHOOK_SECRET');
  assert.equal(checkoutConfigState({ ready: true, mode: 'preview', warning: 'Preview only' }, true).warning, 'Preview only');
  assert.equal(checkoutConfigState({ ready: true, mode: 'stripe' }, false).mode, 'error');
  assert.equal(checkoutConfigState(null, true).mode, 'error');
});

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
  const response = await reserve({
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
    id: '00000000-0000-4000-8000-000000000123', code: 'LM-123', customer_id: 'customer-1', provider_id: 'pro-1',
    provider_name: 'Test Pro', status: 'pending_payment', payment_status: 'pending', payment_mode: 'stripe',
    selected_package: { hours: 2 }, add_ons: [], total_amount: 105,
    applied_commission_rate: 0.18, preferred_date: futureDate, preferred_time_slot: 'morning',
    stripe_checkout_session_id: null, checkout_parameters: null, hold_expiration_processing: false,
    hold_expires_at: new Date(Date.now() + 900000).toISOString(),
  };
  const calls = [];
  globalThis.checkoutTestPublicClient = {
    from(table) {
      assert.equal(table, 'pros');
      return {
        select() { return this; }, eq() { return this; }, in() { return this; },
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
        select() { return this; }, eq() { return this; }, in() { return this; }, is() { return this; }, gt() { return this; },
        update(value) { patch = value; return this; },
        async maybeSingle() {
          if (patch) {
            Object.assign(booking, patch);
            return { data: { id: booking.id, checkout_parameters: booking.checkout_parameters }, error: null };
          }
          return { data: { ...booking }, error: null };
        },
      };
    },
  };
  globalThis.checkoutTestStripe = { checkout: { sessions: {
    async create(params, options) {
      calls.push({ type: 'create', params, options });
      return { id: 'cs_test_1', status: 'open', url: 'https://checkout.example.test/session' };
    },
    async retrieve(id) {
      calls.push({ type: 'retrieve', id });
      return { id, status: 'open', url: 'https://checkout.example.test/session', metadata: { booking_id: booking.id } };
    },
  } } };
  const request = () => ({
    headers: new Headers({ Authorization: 'Bearer test-token' }),
    json: async () => ({ bookingId: booking.id }),
  });

  const first = await POST(request());
  const second = await POST(request());
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.equal((await first.json()).url, (await second.json()).url);
  assert.deepEqual(calls.map((call) => call.type), ['create', 'retrieve']);
  assert.equal(calls[0].options.idempotencyKey, `booking-checkout-${booking.id}`);
  assert.equal(booking.stripe_checkout_session_id, 'cs_test_1');
  booking.status = 'cancelled';
  const cancelled = await POST(request());
  assert.equal(cancelled.status, 409);
  assert.deepEqual(calls.map((call) => call.type), ['create', 'retrieve']);
});

test('checkout cannot create a missing booking even when booking details are supplied', async (t) => {
  const oldAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  t.after(() => {
    if (oldAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = oldAppUrl;
  });
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  globalThis.checkoutTestService = {
    auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } }, error: null }) },
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: null, error: null }; },
        insert() { throw new Error('checkout must not insert bookings'); },
      };
    },
  };
  const response = await POST({
    headers: new Headers({ Authorization: 'Bearer test-token' }),
    json: async () => ({ bookingId: '00000000-0000-4000-8000-000000000123', booking: { date: futureDate } }),
  });
  assert.equal(response.status, 409);
});

test('checkout reports missing security configuration rather than starting Stripe', async (t) => {
  const oldAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  t.after(() => {
    if (oldAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = oldAppUrl;
    delete globalThis.checkoutTestReadiness;
  });
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  globalThis.checkoutTestService = {};
  globalThis.checkoutTestReadiness = { ready: false, error: 'Missing STRIPE_WEBHOOK_SECRET' };
  const response = await POST({ json: async () => ({ bookingId: '00000000-0000-4000-8000-000000000123' }) });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /STRIPE_WEBHOOK_SECRET/);
});

test('booking verification logs the database error and identifies missing hold migrations', async (t) => {
  const oldAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  const oldError = console.error;
  t.after(() => {
    console.error = oldError;
    if (oldAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = oldAppUrl;
  });
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  globalThis.checkoutTestPublicClient = {
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() {
          return { data: { hourly_rate: 50, loyalty_tier: 'Bronze', category: 'home-cleaning', full_name: 'Test Pro', custom_addons: [] }, error: null };
        },
      };
    },
  };
  const databaseError = {
    code: '42703', message: 'column bookings.hold_expires_at does not exist',
    details: 'schema mismatch', hint: 'Apply the migration',
  };
  let logged;
  console.error = (...args) => { logged = args; };
  globalThis.checkoutTestService = {
    auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } }, error: null }) },
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: null, error: databaseError }; },
        insert() { throw new Error('must not insert after verification failure'); },
      };
    },
    rpc() { throw new Error('must not check availability after verification failure'); },
  };
  const response = await reserve({
    headers: new Headers({ Authorization: 'Bearer test-token' }),
    json: async () => ({
      bookingCode: 'LM-new', providerId: 'pro-1', hourlyRate: 50, hours: 2, addOns: [],
      booking: { date: futureDate, timeSlot: 'morning', customerZip: '90012', totalAmount: 105, legalAcknowledged: true },
    }),
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /Phase Q and Phase R/);
  assert.equal(logged[1], databaseError);
});

test('booking reserves the slot without creating a Stripe session and returns 409 on conflicts', async (t) => {
  const oldAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  t.after(() => {
    if (oldAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = oldAppUrl;
    delete globalThis.checkoutTestDevelopment;
    delete globalThis.checkoutTestScheduled;
  });
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  globalThis.checkoutTestPublicClient = {
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() {
          return { data: { hourly_rate: 50, loyalty_tier: 'Bronze', category: 'home-cleaning', full_name: 'Test Pro', custom_addons: [] }, error: null };
        },
      };
    },
  };
  for (const scenario of ['occupied', 'lookup-error', 'race', 'blocked', 'insert-error', 'success']) {
    const calls = [];
    let inserted;
    globalThis.checkoutTestDevelopment = scenario === 'success';
    globalThis.checkoutTestService = {
      auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } }, error: null }) },
      async rpc(name, args) {
        calls.push('availability');
        assert.equal(name, 'get_pro_booked_slots');
        assert.equal(args.p_pro_id, 'pro-1');
        return scenario === 'lookup-error' ? { data: null, error: { message: 'unavailable' } }
          : { data: scenario === 'occupied' ? [{ booked_date: futureDate, time_slot: 'morning' }] : [], error: null };
      },
      from(table) {
        assert.equal(table, 'bookings');
        let operation = 'read';
        return {
          select() { return this; }, eq() { return this; }, in() { return this; }, gte() { return this; },
          then(resolve) { resolve({ data: [], error: null }); },
          insert(value) { operation = 'insert'; inserted = value; calls.push('insert'); return this; },
          update() { operation = 'update'; calls.push('link'); return this; },
          async maybeSingle() {
            return operation === 'read' ? { data: null, error: null } : { data: { id: 'booking-123' }, error: null };
          },
          async single() {
            if (scenario === 'race') return { data: null, error: { code: '23505', message: 'bookings_pro_slot_unique' } };
            if (scenario === 'blocked') return { data: null, error: { code: 'P0001', message: 'pro_slot_blocked' } };
            if (scenario === 'insert-error') return { data: null, error: { code: 'XX000', message: 'database unavailable' } };
            return { data: { ...inserted, id: 'booking-123', stripe_checkout_session_id: null, hold_expires_at: new Date(Date.now() + 900000).toISOString() }, error: null };
          },
        };
      },
    };
    globalThis.checkoutTestStripe = { checkout: { sessions: {
      async create(params, options) {
        calls.push('stripe');
        assert.equal(params.metadata.booking_id, 'booking-123');
        assert.equal(options.idempotencyKey, 'booking-checkout-booking-123');
        return { id: 'cs_test_1', url: 'https://checkout.example.test/session' };
      },
    } } };
    const originalError = console.error;
    if (scenario === 'lookup-error' || scenario === 'insert-error') console.error = () => {};
    let response;
    try {
      response = await reserve({
        headers: new Headers({ Authorization: 'Bearer test-token' }),
        json: async () => ({
          bookingCode: 'LM-new', providerId: 'pro-1', hourlyRate: 50, hours: 2, addOns: [],
          booking: { date: futureDate, timeSlot: 'morning', customerZip: '90012', totalAmount: 105, legalAcknowledged: true },
        }),
      });
    } finally {
      console.error = originalError;
    }
    if (scenario === 'success') {
      assert.equal(response.status, 200);
      assert.equal(inserted.status, 'pending_payment');
      assert.equal(inserted.payment_status, 'pending');
      assert.deepEqual(calls, ['availability', 'insert']);
      assert.equal((await response.json()).bookingId, 'booking-123');
      assert.equal(globalThis.checkoutTestScheduled.id, 'booking-123');
      assert.equal(typeof globalThis.checkoutTestScheduled.cleanup, 'function');
    } else {
      assert.equal(response.status, ['lookup-error', 'insert-error'].includes(scenario) ? 503 : 409);
      assert.equal(calls.includes('stripe'), false);
      if (scenario === 'occupied' || scenario === 'lookup-error') assert.equal(calls.includes('insert'), false);
    }
  }
});

test('booking rejects past and same-day dates before touching the database', async (t) => {
  const oldAppUrl = process.env.NEXT_PUBLIC_APP_URL;
  t.after(() => {
    if (oldAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL;
    else process.env.NEXT_PUBLIC_APP_URL = oldAppUrl;
  });
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  globalThis.checkoutTestPublicClient = {
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() {
          return { data: { hourly_rate: 50, loyalty_tier: 'Bronze', category: 'home-cleaning', full_name: 'Test Pro', custom_addons: [] }, error: null };
        },
      };
    },
  };
  globalThis.checkoutTestService = {
    auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } }, error: null }) },
    from() { throw new Error('must not query bookings for an old date'); },
  };
  const today = losAngelesToday();
  for (const dates of [
    { date: '2026-12-14' },
    { date: today },
    { date: futureDate, alternateDate: today, alternateTimeSlot: 'morning' },
  ]) {
    const response = await reserve({
      headers: new Headers({ Authorization: 'Bearer test-token' }),
      json: async () => ({
        bookingCode: 'LM-old', providerId: 'pro-1', hourlyRate: 50, hours: 2, addOns: [],
        booking: { ...dates, timeSlot: 'morning', totalAmount: 105, legalAcknowledged: true },
      }),
    });
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /after today/);
  }
});

test('reconciliation rejects a booking whose stored session link is stale or missing', async (t) => {
  t.mock.method(console, 'error', () => {});
  const updates = [];
  globalThis.checkoutTestService = {
    auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } }, error: null }) },
    from(table) {
      assert.equal(table, 'bookings');
      let mode = 'select';
      let isUpdate = false;
      const builder = {
        select() { mode = 'select'; return this; },
        update() { mode = 'update'; isUpdate = true; return this; },
        eq(column, value) {
          // `value` is intentionally unused: the mock only tracks filter columns.
          void value;
          if (mode === 'update') {
            if (column === 'id' || column === 'code') return this;
            if (column === 'total_amount' || column === 'payment_status') return this;
            if (column === 'status') return this;
            if (column === 'hold_expires_at') return this;
            if (column === 'customer_id') return this;
            // stripe_checkout_session_id should NOT be a required filter anymore
            assert.notEqual(column, 'stripe_checkout_session_id');
            return this;
          }
          return this;
        },
        in() { return this; },
        maybeSingle() {
          if (isUpdate) {
            updates.push({ confirmed: true });
            return Promise.resolve({ data: { id: 'booking-123' }, error: null });
          }
          return Promise.resolve({
            data: {
              id: 'booking-123', code: 'LM-123', status: 'pending_payment',
              payment_status: 'pending', preferred_date: futureDate,
              preferred_time_slot: 'morning', total_amount: 105,
              // stale/different session link than the one being reconciled
              stripe_checkout_session_id: 'cs_stale',
              hold_expires_at: new Date(Date.now() + 600000).toISOString(),
            },
            error: null,
          });
        },
      };
      return builder;
    },
  };
  const session = {
    id: 'cs_fresh', mode: 'payment', currency: 'usd', amount_total: 10500,
    status: 'complete', payment_status: 'paid', livemode: false,
    payment_intent: 'pi_123',
    metadata: { booking_id: 'booking-123', booking_code: 'LM-123' },
  };
  const result = await reconcileCheckoutSession(globalThis.checkoutTestService, session, 'customer-1');
  assert.equal(result.ok, false);
  assert.equal(result.status, 409);
  assert.deepEqual(updates, []);
});
