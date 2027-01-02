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

// The connection codes, joined to their booking like the real query.
function holdSources(rows) {
  const filters = [];
  const query = {
    select: () => query,
    eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
    gte: (key, value) => { filters.push((row) => row[key] >= value); return query; },
    upsert: async (row) => {
      if (globalThis.limitTestNoSourceTable) return { error: { message: 'missing table' } };
      if (!sources.some((item) => item.booking_id === row.booking_id && item.network_hash === row.network_hash)) {
        sources.push({ created_at: new Date().toISOString(), ...row });
      }
      return { error: null };
    },
    then: (resolve, reject) => Promise.resolve(globalThis.limitTestNoSourceTable
      ? { data: null, error: { message: 'missing table' } }
      : {
        data: sources.filter((row) => filters.every((filter) => filter(row)))
          .map((row) => ({ bookings: rows.find((booking) => booking.id === row.booking_id) })),
        error: null,
      }).then(resolve, reject),
  };
  return query;
}
let sources = [];
let customerId = 'customer-1';

// A small stand-in for the bookings table.
function world(rows) {
  sources = [];
  customerId = 'customer-1';
  globalThis.limitTestNoSourceTable = false;
  globalThis.limitTestPublicClient = { from: () => ({
    select() { return this; }, eq() { return this; },
    async maybeSingle() {
      return { data: { hourly_rate: 50, loyalty_tier: 'Bronze', category: 'home-cleaning', full_name: 'Test Pro', custom_addons: [] }, error: null };
    },
  }) };
  globalThis.limitTestService = {
    auth: { getUser: async () => ({ data: { user: { id: customerId } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from(table) {
      if (table === 'pros_public') {
        return {
          select() { return this; }, eq() { return this; },
          async maybeSingle() { return { data: globalThis.limitTestProGone ? null : { id: 'pro-1' }, error: null }; },
        };
      }
      if (table === 'booking_hold_sources') return holdSources(rows);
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
        limit: () => query,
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

// ---- One connection, many accounts ----
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
const HOME = '203.0.113.7';

// A new account asks for a slot from the given connection.
async function from(address, account, code, providerId = 'pro-1') {
  customerId = account;
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  const response = await reserve({
    headers: new Headers({ Authorization: 'Bearer test-token', 'x-vercel-forwarded-for': address }),
    json: async () => ({
      bookingCode: code, providerId, hourlyRate: 50, hours: 2, addOns: [],
      booking: { date: futureDate, timeSlot: 'morning', totalAmount: 105, legalAcknowledged: true },
    }),
  });
  return { status: response.status, body: await response.json() };
}

const heldRows = (rows) => rows.filter((row) => row.status === 'pending_payment');

test('extra accounts on one connection cannot hold more than three slots of a Pro', async () => {
  const rows = world([]);
  for (const n of [1, 2, 3]) assert.equal((await from(HOME, `account-${n}`, `LM-${n}`)).status, 200);
  const refused = await from(HOME, 'account-4', 'LM-4');
  assert.equal(refused.status, 429);
  assert.match(refused.body.error, /internet connection/);
  assert.equal(rows.length, 3);
  assert.equal((await from('198.51.100.9', 'neighbour', 'LM-5')).status, 200);
});

test('one connection may hold five slots at once across all Pros', async () => {
  world([]);
  const pros = ['pro-1', 'pro-1', 'pro-1', 'pro-2', 'pro-2'];
  for (const [n, pro] of pros.entries()) {
    assert.equal((await from(HOME, `account-${n}`, `LM-${n}`, pro)).status, 200);
  }
  assert.equal((await from(HOME, 'account-6', 'LM-6', 'pro-3')).status, 429);
});

test('daily connection limits: six per Pro and twenty in all', async () => {
  const rows = world([]);
  // Each hold is given up before the next one, so only the daily counts grow.
  const attempt = async (n, pro) => {
    const result = await from(HOME, `account-${n}`, `LM-${n}`, pro);
    rows.forEach((row) => { row.status = 'cancelled'; });
    return result.status;
  };
  for (let n = 0; n < 6; n++) assert.equal(await attempt(n, 'pro-1'), 200);
  assert.equal(await attempt(6, 'pro-1'), 429);
  for (let n = 7; n < 21; n++) assert.equal(await attempt(n, `pro-${2 + (n % 5)}`), 200, `attempt ${n}`);
  assert.equal(await attempt(21, 'pro-9'), 429);
});

test('parallel requests from many accounts cannot pass the connection limit', async () => {
  const rows = world([]);
  // customerId is read when each request signs in, so give every request its own.
  let next = 0;
  globalThis.limitTestService.auth.getUser = async () => ({ data: { user: { id: `parallel-${next++}` } }, error: null });
  await Promise.all([1, 2, 3, 4, 5, 6].map((n) => from(HOME, 'unused', `LM-${n}`)));
  assert.ok(heldRows(rows).length <= 3, `${heldRows(rows).length} slots held`);
});

test('a customer who has paid before is not limited by a shared connection', async () => {
  world([hold('LM-paid', { customer_id: 'regular', payment_status: 'paid', status: 'completed' })]);
  for (const n of [1, 2, 3]) await from(HOME, `account-${n}`, `LM-${n}`);
  assert.equal((await from(HOME, 'regular', 'LM-regular')).status, 200);
});

test('paid bookings free the connection again', async () => {
  const rows = world([]);
  for (const n of [1, 2, 3]) await from(HOME, `account-${n}`, `LM-${n}`);
  rows.forEach((row) => Object.assign(row, { payment_status: 'paid', status: 'confirmed' }));
  assert.equal((await from(HOME, 'account-4', 'LM-4')).status, 200);
});

test('IPv6 addresses of one line count as one connection', async () => {
  world([]);
  for (const n of [1, 2, 3]) {
    assert.equal((await from(`2001:db8:1:2::${n}`, `account-${n}`, `LM-${n}`)).status, 200);
  }
  assert.equal((await from('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd', 'account-4', 'LM-4')).status, 429);
  assert.equal((await from('2001:db8:1:3::1', 'account-5', 'LM-5')).status, 200);
});

test('only a one-way code is stored, and only when the address is known', async () => {
  world([]);
  await from(HOME, 'account-1', 'LM-1');
  assert.equal(sources.length, 1);
  assert.match(sources[0].network_hash, /^[0-9a-f]{64}$/);
  world([]);
  assert.equal((await from('not-an-address', 'account-1', 'LM-1')).status, 200);
  assert.equal(sources.length, 0);
});

test('a missing connection table never blocks a booking', async () => {
  const rows = world([]);
  globalThis.limitTestNoSourceTable = true;
  for (const n of [1, 2, 3, 4]) assert.equal((await from(HOME, `account-${n}`, `LM-${n}`)).status, 200);
  assert.equal(heldRows(rows).length, 4);
});

test('renewing an expired hold also respects the connection limit', async () => {
  const rows = world([]);
  for (const n of [1, 2, 3]) await from(HOME, `account-${n}`, `LM-${n}`);
  rows.push(expired({ provider_id: 'pro-1' }));
  const refused = await from(HOME, 'customer-1', 'LM-again');
  assert.equal(refused.status, 429);
  assert.match(refused.body.error, /internet connection/);
  assert.ok(Date.parse(rows.at(-1).hold_expires_at) < Date.now());

  resumeWorld({});
  assert.equal((await resume()).status, 200);
});
