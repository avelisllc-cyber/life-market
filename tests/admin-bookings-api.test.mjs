import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'server-only': '',
  '@supabase/supabase-js': 'export const createClient = (...args) => globalThis.adminApiCreateSessionClient(...args);',
  './service': 'export const getServiceClient = () => globalThis.adminApiService;',
  './env': 'export const getSupabaseEnvironment = () => globalThis.adminApiEnvironment;',
  './server': 'export const getSupabaseServerClient = async () => globalThis.adminApiCookieClient;',
  'stripe': 'export default class Stripe {}',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy";',
  '@/lib/lifemarket/admin-refunds': 'export const executeAdminRefund = (...args) => globalThis.adminApiRefund(...args);',
};
const files = {
  '@/lib/supabase/admin-api': '../lib/supabase/admin-api.ts',
  './admin-access': '../lib/supabase/admin-access.ts',
  '@/lib/lifemarket/admin-bookings': '../lib/lifemarket/admin-bookings.ts',
  '@/lib/payout': '../lib/payout.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in files) return { url: new URL(files[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { GET } = await import('../app/api/admin/bookings/route.ts');
const { POST } = await import('../app/api/admin/bookings/action/route.ts');
const bookingId = '12345678-1234-1234-1234-123456789abc';

function setup({ role = 'admin', user = { id: 'admin-1', email: 'admin@example.test' }, authError = null, profileError = null, bookingError = null, rpcError = null, paymentIntent = 'pi_test', paymentStatus = 'paid', totalAmount = 100, refundedAmount = 0 } = {}) {
  const calls = [];
  globalThis.adminApiEnvironment = { url: 'https://test.invalid', anonKey: 'anon-key' };
  const sessionClient = {
    auth: { async getUser(token) { calls.push({ token, client: 'session' }); return { data: { user }, error: authError }; } },
    from(table) {
      calls.push({ table, client: 'session' });
      return { select() { return this; }, eq() { return this; }, async maybeSingle() {
        return { data: role ? { role } : null, error: profileError };
      } };
    },
  };
  globalThis.adminApiCookieClient = sessionClient;
  globalThis.adminApiCreateSessionClient = (url, key, options) => {
    calls.push({ url, key, options });
    return sessionClient;
  };
  globalThis.adminApiService = {
    async rpc(name, args) {
      calls.push({ rpc: name, args });
      return { data: args.p_action === 'hold_payout' ? 'Payout marked held; no funds were moved.' : 'Payout marked released; no funds were moved.', error: rpcError };
    },
    from(table) {
      let columns;
      let afterId = null;
      let filteredId = null;
      const builder = {
        select(value) { columns = value; calls.push({ table, columns }); return this; },
        eq(field, value) { if (field === 'id') filteredId = value; calls.push({ table, filter: field, value }); return this; },
        gt(field, value) { if (field === 'id') afterId = value; return this; },
        in() { return this; },
        order() { return this; },
        limit() { return this; },
        async maybeSingle() {
          if (table === 'profiles') return { data: role ? { role } : null, error: profileError };
          return { data: { id: bookingId, stripe_payment_intent_id: paymentIntent, payment_status: paymentStatus, total_amount: totalAmount, refunded_amount: refundedAmount }, error: bookingError };
        },
        then(resolve, reject) {
          let result;
          if (bookingError && table === 'bookings') result = { data: null, error: bookingError };
          else if (table === 'bookings' && columns.includes('refunded_amount, commission_amount')) {
            result = { data: afterId ? [] : [
              { id: '1', code: 'LM-1', customer_id: null, customer_name: 'Customer', customer_email: 'customer@example.test', payment_status: 'paid', total_amount: 100, refunded_amount: 25, commission_amount: 18, platform_fee: 18 },
              { id: '2', code: 'LM-2', customer_id: null, customer_name: null, customer_email: null, payment_status: 'refunded', total_amount: 50, refunded_amount: 50, commission_amount: null, platform_fee: 0 },
            ], error: null };
          } else if (table === 'bookings' && columns.startsWith('id, code')) {
            result = { data: !filteredId || filteredId === bookingId ? [{ id: bookingId, code: 'LM-test' }] : [], error: null };
          } else result = { data: [], error: null };
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return builder;
    },
  };
  return calls;
}

function request(view = 'list', token = 'token') {
  return new Request(`http://localhost/api/admin/bookings?view=${view}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });
}

test('booking views reject missing, invalid and non-admin sessions before reading bookings', async (t) => {
  t.mock.method(console, 'error', () => {});
  let calls = setup({ user: null });
  assert.equal((await GET(request('list', null))).status, 401);
  assert.ok(!calls.some((call) => call.table === 'bookings'));
  calls = setup({ user: null, authError: { message: 'invalid', status: 401 } });
  assert.equal((await GET(request())).status, 401);
  assert.ok(!calls.some((call) => call.table === 'bookings'));
  calls = setup({ role: 'customer' });
  assert.equal((await GET(request())).status, 403);
  assert.ok(!calls.some((call) => call.table === 'bookings'));
  calls = setup({ profileError: { message: 'denied' } });
  let response = await GET(request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'ADMIN_PROFILE_CHECK_FAILED');
  assert.ok(!calls.some((call) => call.table === 'bookings'));
  setup();
  globalThis.adminApiService = null;
  response = await GET(request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'SUPABASE_SERVICE_CONFIG_MISSING');
});

test('admin list and overview use service data and return no-store responses', async () => {
  const calls = setup();
  const list = await GET(request());
  assert.equal(list.status, 200);
  assert.match(list.headers.get('cache-control'), /no-store/);
  assert.equal((await list.json()).bookings[0].code, 'LM-test');
  const overview = await GET(request('overview'));
  assert.equal(overview.status, 200);
  assert.deepEqual((await overview.json()).overview, {
    count: 2, gross: 150, refunds: 75, net: 75, commission: 13.5,
    refundedCustomers: [
      { id: '1', code: 'LM-1', customerName: 'Customer', customerEmail: 'customer@example.test', refundedAmount: 25, fullRefund: false },
      { id: '2', code: 'LM-2', customerName: null, customerEmail: null, refundedAmount: 50, fullRefund: true },
    ],
  });
  assert.ok(calls.some((call) => call.table === 'bookings'));
  assert.ok(calls.some((call) => call.table === 'profiles' && call.client === 'session'));
  assert.ok(calls.some((call) => call.options?.global.headers.Authorization === 'Bearer token'));
  assert.equal((await GET(request('unexpected'))).status, 400);
});

test('list can inspect a specific booking outside the recent list and rejects invalid IDs', async () => {
  const calls = setup();
  const response = await GET(request(`list&bookingId=${bookingId}`));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).bookings[0].id, bookingId);
  assert.ok(calls.some((call) => call.table === 'bookings' && call.filter === 'id' && call.value === bookingId));
  const invalid = await GET(request('list&bookingId=not-a-uuid'));
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).code, 'INVALID_BOOKING_ID');
});

test('cookie sessions and verified admin email work without a service-role profile query', async () => {
  let calls = setup({ user: { id: 'admin-1', email: 'avelis.llc@gmail.com' }, profileError: { message: 'denied' } });
  const response = await GET(request('overview', null));
  assert.equal(response.status, 200);
  assert.ok(calls.some((call) => call.client === 'session' && 'token' in call && call.token === undefined));
  assert.ok(!calls.some((call) => call.table === 'profiles'));
  calls = setup();
  assert.equal((await GET(request('list', null))).status, 200);
  assert.ok(calls.some((call) => call.table === 'profiles' && call.client === 'session'));
  calls = setup({ role: 'customer' });
  assert.equal((await GET(request('list', null))).status, 403);
  assert.ok(!calls.some((call) => call.table === 'bookings'));
  assert.equal((await GET(new Request('http://localhost/api/admin/bookings?view=list', {
    headers: { Authorization: 'Basic invalid' },
  }))).status, 401);
  assert.equal((await POST(new Request('http://localhost/api/admin/bookings/action', {
    method: 'POST', body: '{}',
  }))).status, 401);
});

test('configuration and session failures return distinct error codes', async (t) => {
  t.mock.method(console, 'error', () => {});
  setup();
  globalThis.adminApiEnvironment = null;
  let response = await GET(request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'SUPABASE_CONFIG_MISSING');
  setup({ authError: { message: 'unavailable', status: 503 } });
  response = await GET(request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'ADMIN_SESSION_CHECK_FAILED');
  setup();
  globalThis.adminApiCreateSessionClient = () => { throw new Error('unavailable'); };
  response = await GET(request());
  assert.equal(response.status, 503);
  assert.equal((await response.json()).code, 'ADMIN_ACCESS_CHECK_FAILED');
});

test('database failures are reported rather than shown as empty results', async (t) => {
  t.mock.method(console, 'error', () => {});
  setup({ bookingError: { message: 'database unavailable' } });
  const response = await GET(request());
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, 'ADMIN_BOOKINGS_LOAD_FAILED');
  assert.match(body.error, /database unavailable/);
  const overview = await GET(request('overview'));
  assert.equal(overview.status, 503);
  const overviewBody = await overview.json();
  assert.equal(overviewBody.code, 'ADMIN_BOOKINGS_LOAD_FAILED');
  assert.match(overviewBody.error, /database unavailable/);
});

test('full refund action requires admin access and forwards to the Stripe refund implementation', async () => {
  const calls = setup({ role: 'customer' });
  const actionRequest = () => new Request('http://localhost/api/admin/bookings/action', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId, action: 'full_refund', amountCents: null }),
  });
  assert.equal((await POST(actionRequest())).status, 403);
  assert.ok(!calls.some((call) => call.table === 'bookings'));
  setup();
  let refundArgs;
  globalThis.adminApiRefund = async (...args) => { refundArgs = args; return { status: 200, message: 'Stripe refund succeeded.', refundState: 'succeeded' }; };
  const response = await POST(actionRequest());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { message: 'Stripe refund succeeded.', refundState: 'succeeded' });
  assert.equal(refundArgs[2].id, bookingId);
  assert.deepEqual(refundArgs.slice(3), ['admin-1', 'full_refund', null, false]);
  globalThis.adminApiRefund = async () => ({ status: 200, message: 'Stripe refund is pending.', refundState: 'pending' });
  assert.equal((await (await POST(actionRequest())).json()).refundState, 'pending');
  globalThis.adminApiRefund = async () => ({ status: 409, message: 'Another refund is pending.' });
  const conflict = await POST(actionRequest());
  assert.equal(conflict.status, 409);
  const conflictBody = await conflict.json();
  assert.equal(conflictBody.code, 'ADMIN_REFUND_CONFLICT');
  assert.match(conflictBody.message, /Another refund is pending/);
  assert.equal(conflictBody.error, conflictBody.message);
});

test('payout actions invoke the local operation and expose conflict details', async () => {
  const calls = setup();
  const actionRequest = (action) => new Request('http://localhost/api/admin/bookings/action', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId, action }),
  });

  for (const action of ['hold_payout', 'release_payout']) {
    const response = await POST(actionRequest(action));
    assert.equal(response.status, 200);
    assert.match((await response.json()).message, /no funds were moved/);
    assert.ok(calls.some((call) => call.rpc === 'admin_booking_payout_action' && call.args.p_action === action));
  }
  setup({ rpcError: { message: 'Payout changed.' } });
  const response = await POST(actionRequest('hold_payout'));
  assert.equal(response.status, 409);
  const body = await response.json();
  assert.equal(body.code, 'ADMIN_BOOKING_ACTION_CONFLICT');
  assert.match(body.message, /Payout changed/);
  assert.equal(body.error, body.message);
});

test('payout actions reject fully refunded bookings and transaction-time refund races', async () => {
  const actionRequest = (action) => new Request('http://localhost/api/admin/bookings/action', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId, action }),
  });
  for (const action of ['hold_payout', 'release_payout']) {
    for (const values of [
      { paymentStatus: 'refunded' },
      { totalAmount: '100.00', refundedAmount: '100.00' },
      { totalAmount: 100, refundedAmount: 101 },
      { totalAmount: 0, refundedAmount: 0 },
    ]) {
      const calls = setup(values);
      const response = await POST(actionRequest(action));
      assert.equal(response.status, 409);
      const body = await response.json();
      assert.equal(body.code, 'PAYOUT_FULLY_REFUNDED');
      assert.match(body.message, /locked.*fully refunded/i);
      assert.ok(!calls.some((call) => call.rpc));
    }
    setup({ rpcError: { code: 'P4091', message: 'Refunded during action.' } });
    const response = await POST(actionRequest(action));
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, 'PAYOUT_FULLY_REFUNDED');
    const calls = setup({ totalAmount: 100, refundedAmount: 99.99 });
    assert.equal((await POST(actionRequest(action))).status, 200);
    assert.ok(calls.some((call) => call.rpc === 'admin_booking_payout_action'));
  }
});

test('partial refunds validate cents before database actions and forward amount and reason', async () => {
  const makeRequest = (fields) => new Request('http://localhost/api/admin/bookings/action', {
    method: 'POST',
    headers: { Authorization: 'Bearer token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ bookingId, action: 'partial_refund', ...fields }),
  });
  let calls = setup({ paymentIntent: null });
  for (const amountCents of [undefined, null, 0, -1, 1.5, '100']) {
    const response = await POST(makeRequest({ amountCents }));
    assert.equal(response.status, 400);
  }
  assert.ok(!calls.some((call) => call.table === 'bookings' || call.rpc));
  assert.equal((await POST(makeRequest({ amountCents: 100 }))).status, 409);
  calls = setup();
  assert.equal((await POST(makeRequest({ amountCents: 100, reason: 'x'.repeat(501) }))).status, 400);
  assert.ok(!calls.some((call) => call.table === 'bookings'));
  let args;
  globalThis.adminApiRefund = async (...values) => { args = values; return { status: 200, message: 'Stripe refund succeeded.', refundState: 'succeeded', refundAmountCents: 1250, refundedAmountCents: 1750, remainingAmountCents: 8250 }; };
  const response = await POST(makeRequest({ amountCents: 1250, reason: '  Service issue  ' }));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { message: 'Stripe refund succeeded.', refundState: 'succeeded', refundAmountCents: 1250, refundedAmountCents: 1750, remainingAmountCents: 8250 });
  assert.deepEqual(args.slice(3), ['admin-1', 'partial_refund', 1250, false, 'Service issue']);
});
