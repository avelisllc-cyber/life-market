import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.limitTestStripe; } }',
  '@supabase/supabase-js': 'export const createClient = () => globalThis.limitTestPublicClient;',
  '@/lib/supabase/commission-rates': 'export const getCommissionRates = async () => ({ Bronze: 0.18, Silver: 0.16, Gold: 0.15 });',
  '@/lib/supabase/env': 'export const getSupabaseEnvironment = () => ({ url: "https://example.test", anonKey: "test-key" });',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.limitTestService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy"; export const configuredWebhookSecret = () => "whsec_dummy";',
  '@/lib/booking-cron': 'export const developmentHoldCleanupEnabled = () => false; export const scheduleDevelopmentHoldCleanup = () => {};',
  '@/lib/checkout-readiness': 'export const checkoutReadiness = () => ({ ready: true });',
  '@/lib/booking-holds': 'export const cleanupBookingHolds = async () => ({ processed: 0, failures: 0 });',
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
const { POST: reserve } = await import('../app/api/bookings/route.ts');
const { forPro, PRO_BOOKING_COLUMNS } = await import('../lib/lifemarket/pro-bookings.ts');
const { POST: checkout } = await import('../app/api/checkout/route.ts');

const futureDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const ahead = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();

// A small stand-in for the bookings table.
function world(rows) {
  globalThis.limitTestPublicClient = { from: () => ({
    select() { return this; }, eq() { return this; },
    async maybeSingle() {
      return { data: { hourly_rate: 50, loyalty_tier: 'Bronze', category: 'home-cleaning', full_name: 'Test Pro', custom_addons: [] }, error: null };
    },
  }) };
  globalThis.limitTestService = {
    auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from(table) {
      if (table === 'pros_public') {
        return {
          select() { return this; }, eq() { return this; },
          async maybeSingle() { return { data: globalThis.limitTestProGone ? null : { id: 'pro-1' }, error: null }; },
        };
      }
      const filters = [];
      let patch = null;
      let added = null;
      let single = false;
      const run = () => {
        if (added) {
          const row = { id: `new-${rows.length}`, hold_expires_at: ahead(15), ...added };
          rows.push(row);
          return { data: { ...row }, error: null };
        }
        const found = rows.filter((row) => filters.every((filter) => filter(row)));
        if (patch) found.forEach((row) => Object.assign(row, patch));
        const copy = found.map((row) => ({ ...row }));
        return { data: single ? copy[0] ?? null : copy, error: null };
      };
      const query = {
        select: () => query,
        insert: (values) => { added = values; return query; },
        update: (values) => { patch = values; return query; },
        eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
        gte: (key, value) => { filters.push((row) => row[key] >= value); return query; },
        gt: (key, value) => { filters.push((row) => row[key] > value); return query; },
        is: (key, value) => { filters.push((row) => (row[key] ?? null) === value); return query; },
        maybeSingle: () => { single = true; return query; },
        single: () => { single = true; return query; },
        then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
      };
      return query;
    },
  };
  return rows;
}

const hold = (code, changes = {}) => ({
  id: code, code, customer_id: 'customer-1', payment_mode: 'stripe', payment_status: 'pending',
  status: 'pending_payment', hold_expires_at: ahead(10), created_at: ago(5), ...changes,
});

function request(bookingCode, details = {}) {
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  return reserve({
    headers: new Headers({ Authorization: 'Bearer test-token' }),
    json: async () => ({
      bookingCode, providerId: 'pro-1', hourlyRate: 50, hours: 2, addOns: [],
      booking: { date: futureDate, timeSlot: 'morning', totalAmount: 105, legalAcknowledged: true, ...details },
    }),
  });
}

test('a customer may hold three unpaid slots at once, not a fourth', async () => {
  const rows = world([hold('LM-1'), hold('LM-2')]);
  assert.equal((await request('LM-3')).status, 200);
  assert.equal((await request('LM-4')).status, 429);
  assert.equal(rows.length, 3);
});

test('parallel requests cannot pass the limit', async () => {
  const rows = world([hold('LM-1'), hold('LM-2')]);
  const results = await Promise.all(['LM-3', 'LM-4', 'LM-5', 'LM-6'].map(request));
  const held = rows.filter((row) => row.status === 'pending_payment').length;
  assert.ok(held <= 3, `${held} slots held`);
  assert.equal(results.filter((result) => result.status === 200).length, held - 2);
});

test('ten unpaid attempts in a day stop further ones; paid and older ones do not count', async () => {
  const cancelled = { status: 'cancelled' };
  const rows = world([
    ...Array.from({ length: 9 }, (_, index) => hold(`LM-c${index}`, cancelled)),
    hold('LM-paid', { payment_status: 'paid', status: 'confirmed' }),
    hold('LM-old', { ...cancelled, created_at: ago(25 * 60) }),
  ]);
  assert.equal((await request('LM-tenth')).status, 200);
  assert.equal((await request('LM-eleventh')).status, 429);
  assert.equal(rows.length, 12);
});

// The stored row has to match the request for an expired hold to be renewed.
const expired = (changes) => hold('LM-again', {
  provider_id: 'pro-1', preferred_date: futureDate, preferred_time_slot: 'morning',
  add_ons: [], selected_package: { hours: 2 }, total_amount: 105, applied_commission_rate: 0.18,
  hold_expires_at: ago(1), hold_expiration_processing: false, ...changes,
});
// Sends hours and add-ons where the site does: beside `booking`, not inside it.
const renew = () => request('LM-again');

test('an expired hold can be renewed only within an hour of the first attempt', async () => {
  world([expired({ created_at: ago(30) })]);
  assert.equal((await renew()).status, 200);
  const rows = world([expired({ created_at: ago(61) })]);
  assert.equal((await renew()).status, 409);
  assert.ok(Date.parse(rows[0].hold_expires_at) < Date.now());
});

test('a renewed hold keeps the same booking and holds the slot again', async () => {
  const rows = world([expired()]);
  const response = await renew();
  assert.equal(response.status, 200);
  assert.equal((await response.json()).bookingId, 'LM-again');
  assert.equal(rows.length, 1);
  assert.ok(Date.parse(rows[0].hold_expires_at) > Date.now());
});

test('a hold is not renewed when hours or add-ons differ, or cleanup has claimed it', async () => {
  for (const changes of [
    { selected_package: { hours: 3 } },
    { add_ons: ['Deep clean'] },
    { hold_expiration_processing: true },
  ]) {
    const rows = world([expired(changes)]);
    const before = rows[0].hold_expires_at;
    assert.equal((await renew()).status, 409, JSON.stringify(changes));
    assert.equal(rows[0].hold_expires_at, before);
    assert.equal(rows.length, 1);
  }
});

test('renewing an expired hold also respects the limit', async () => {
  const rows = world([expired(), hold('LM-1'), hold('LM-2'), hold('LM-3')]);
  assert.equal((await renew()).status, 429);
  assert.ok(Date.parse(rows[0].hold_expires_at) < Date.now());
});

// "Resume Stripe checkout" on My Bookings sends only the booking ID.
const BOOKING_ID = '00000000-0000-4000-8000-000000000001';

function resumeWorld(changes = {}, { session = 'open', proGone = false, others = [] } = {}) {
  globalThis.limitTestProGone = proGone;
  globalThis.limitTestStripe = { checkout: { sessions: {
    retrieve: async () => ({ id: 'cs_1', status: session, url: 'https://checkout.example.test/old', metadata: { booking_id: BOOKING_ID } }),
    create: async () => ({ id: 'cs_new', status: 'open', url: 'https://checkout.example.test/new' }),
  } } };
  return world([expired({ id: BOOKING_ID, stripe_checkout_session_id: 'cs_1', ...changes }), ...others]);
}

function resume() {
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  return checkout({
    headers: new Headers({ Authorization: 'Bearer test-token' }),
    json: async () => ({ bookingId: BOOKING_ID }),
  });
}

test('resuming an expired hold renews it and opens checkout at the accepted price', async () => {
  for (const [changes, url] of [
    [{}, 'https://checkout.example.test/old'],
    [{ stripe_checkout_session_id: null }, 'https://checkout.example.test/new'],
  ]) {
    const rows = resumeWorld(changes);
    const response = await resume();
    assert.equal(response.status, 200);
    assert.equal((await response.json()).url, url);
    assert.ok(Date.parse(rows[0].hold_expires_at) > Date.now());
    assert.equal(rows[0].total_amount, 105);
  }
});

test('a hold that cannot be renewed tells the customer to book again', async () => {
  for (const [changes, options] of [
    [{ created_at: ago(61) }],
    [{ hold_expiration_processing: true }],
    [{ status: 'cancelled' }],
    [{ preferred_date: '2020-01-01' }],
    [{}, { proGone: true }],
    [{}, { session: 'expired' }],
  ]) {
    const rows = resumeWorld(changes, options);
    const before = rows[0].hold_expires_at;
    const response = await resume();
    const label = JSON.stringify([changes, options]);
    assert.equal(response.status, 409, label);
    const body = await response.json();
    assert.equal(body.holdEnded, true, label);
    assert.match(body.error, /book again/, label);
    assert.equal(rows[0].hold_expires_at, before, label);
  }
});

test('a customer who has paid is never told to book again', async () => {
  for (const [changes, options, message] of [
    [{ hold_expiration_processing: true, created_at: ago(120) }, { session: 'complete' }, /being processed/],
    [{ status: 'cancelled' }, { session: 'complete' }, /being processed/],
    [{ status: 'confirmed', payment_status: 'paid' }, {}, /already paid/],
  ]) {
    resumeWorld(changes, options);
    const response = await resume();
    const body = await response.json();
    assert.equal(response.status, 409);
    assert.match(body.error, message);
    assert.equal(body.holdEnded, undefined);
  }
});

test('resuming also respects the limit of three active holds', async () => {
  const rows = resumeWorld({}, { others: [hold('LM-1'), hold('LM-2'), hold('LM-3')] });
  assert.equal((await resume()).status, 429);
  assert.ok(Date.parse(rows[0].hold_expires_at) < Date.now());
});

test('a Pro never gets the customer email or Stripe fields, nor who an unpaid customer is', () => {
  const columns = PRO_BOOKING_COLUMNS.split(', ');
  for (const hidden of ['customer_email', 'saved_address_id', 'stripe_payment_intent_id', 'stripe_checkout_session_id', 'checkout_parameters']) {
    assert.equal(columns.includes(hidden), false, hidden);
  }
  const row = { customer_id: 'customer-1', status: 'pending_payment', payment_status: 'pending', customer_name: 'Ana', customer_address: '1 Main St' };
  assert.equal(forPro(row, 'pro-user').customer_name, null);
  assert.equal(forPro(row, 'pro-user').customer_address, null);
  assert.equal(forPro({ ...row, status: 'cancelled' }, 'pro-user').customer_name, null);
  assert.equal(forPro({ ...row, status: 'confirmed', payment_status: 'paid' }, 'pro-user').customer_address, '1 Main St');
  assert.equal(forPro(row, 'customer-1').customer_name, 'Ana');
});
