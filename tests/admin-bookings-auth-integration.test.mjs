import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  'next/server': 'export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'next/headers': 'export const cookies = async () => ({ getAll: () => [], set: () => {} });',
  'server-only': '',
};
const files = {
  '@/lib/supabase/admin-api': '../lib/supabase/admin-api.ts',
  '@/lib/lifemarket/admin-bookings': '../lib/lifemarket/admin-bookings.ts',
  '@/lib/payout': '../lib/payout.ts',
  './service': '../lib/supabase/service.ts',
  './server': '../lib/supabase/server.ts',
  './env': '../lib/supabase/env.ts',
  './admin-access': '../lib/supabase/admin-access.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in files) return { url: new URL(files[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { GET } = await import('../app/api/admin/bookings/route.ts');

test('real Supabase clients keep bearer session and service credentials separate', async (t) => {
  const names = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'];
  const previous = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
    for (const name of names) {
      if (previous[name] === undefined) delete process.env[name];
      else process.env[name] = previous[name];
    }
  });
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://supabase.invalid';
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon-test-key';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'sb_secret_unit_test';
  const calls = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    const headers = new Headers(init.headers);
    calls.push({ path: url.pathname, method: init.method, apikey: headers.get('apikey'), authorization: headers.get('authorization') });
    if (url.pathname === '/auth/v1/user') {
      return Response.json({ id: 'admin-1', email: 'admin@example.test', aud: 'authenticated' });
    }
    if (url.pathname === '/rest/v1/rpc/is_life_market_admin') return Response.json(true);
    if (url.pathname === '/rest/v1/bookings') {
      if (url.searchParams.has('id')) return Response.json([]);
      return Response.json([{ id: 'booking-1', code: 'LM-1', customer_id: null, customer_name: null, customer_email: null, payment_status: 'paid', total_amount: 100, refunded_amount: 0, commission_amount: 18, platform_fee: 9 }]);
    }
    throw new Error(`Unexpected request: ${url.pathname}`);
  };
  const response = await GET(new Request('http://localhost/api/admin/bookings?view=overview', {
    headers: { Authorization: 'Bearer user-session-token' },
  }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).overview, { count: 1, gross: 100, refunds: 0, net: 100, commission: 18, refundedCustomers: [] });
  for (const call of calls.filter((item) => item.path !== '/rest/v1/bookings')) {
    assert.equal(call.apikey, 'anon-test-key');
    assert.equal(call.authorization, 'Bearer user-session-token');
  }
  for (const call of calls.filter((item) => item.path === '/rest/v1/bookings')) {
    assert.equal(call.apikey, 'sb_secret_unit_test');
    assert.notEqual(call.authorization, 'Bearer user-session-token');
  }
  assert.equal(calls.filter((item) => item.path === '/rest/v1/bookings').length, 2);
});
