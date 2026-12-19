import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  'server-only': 'export {};',
  'next/server': 'export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  '@supabase/supabase-js': 'export const createClient = () => globalThis.commissionTestAnonClient;',
  './env': 'export const getSupabaseEnvironment = () => globalThis.commissionTestEnvironment;',
  './service': 'export const getServiceClient = () => globalThis.commissionTestServiceClient;',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) {
      return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    }
    if (specifier === '@/lib/payout' || specifier === '../payout') {
      return { url: new URL('../lib/payout.ts', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === '@/lib/supabase/commission-rates') {
      return { url: new URL('../lib/supabase/commission-rates.ts', import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { getCommissionRates } = await import('../lib/supabase/commission-rates.ts');
const { loadPublicCommissionRates } = await import('../lib/lifemarket/public-commission-rates.ts');
const { GET } = await import('../app/api/commission-rates/route.ts');

function clientWith(result) {
  return {
    from(table) {
      assert.equal(table, 'admin_commission_settings');
      return {
        select(columns) {
          assert.equal(columns, 'tier, commission_rate');
          return { abortSignal: async () => result };
        },
      };
    },
  };
}

test('public endpoint returns only configured rates using the server client', async () => {
  globalThis.commissionTestEnvironment = { url: 'https://example.test', anonKey: 'key' };
  globalThis.commissionTestAnonClient = { from: () => assert.fail('Unexpected anonymous request') };
  globalThis.commissionTestServiceClient = clientWith({
    data: [
      { tier: 'Bronze', commission_rate: '0.2', updated_by: 'private' },
      { tier: 'Gold', commission_rate: '0.12' },
    ],
    error: null,
  });
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { Bronze: 0.2, Silver: 0.16, Gold: 0.12 });
});

test('service permission errors retain the database hint in server logs only', async (t) => {
  const originalError = console.error;
  const errors = [];
  t.after(() => { console.error = originalError; });
  console.error = (...args) => errors.push(args);
  globalThis.commissionTestEnvironment = { url: 'https://example.test', anonKey: 'key' };
  globalThis.commissionTestServiceClient = clientWith({
    data: null,
    error: {
      message: 'permission denied for table admin_commission_settings',
      code: '42501',
      hint: 'Grant SELECT to service_role.',
    },
  });
  const response = await GET();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Commission rates are unavailable.' });
  assert.match(String(errors[0][1]), /service access.*Grant SELECT to service_role/);
});

test('anonymous server reads need the public policy and errors are not disguised as defaults', async (t) => {
  const originalError = console.error;
  t.after(() => { console.error = originalError; });
  console.error = () => {};
  globalThis.commissionTestServiceClient = null;
  globalThis.commissionTestAnonClient = clientWith({ data: null, error: { message: 'permission denied' } });
  const response = await GET();
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: 'Commission rates are unavailable.' });

  globalThis.commissionTestAnonClient = clientWith({
    data: [{ tier: 'Silver', commission_rate: 0.13 }],
    error: null,
  });
  assert.deepEqual(await getCommissionRates(), { Bronze: 0.18, Silver: 0.13, Gold: 0.15 });

  globalThis.commissionTestEnvironment = null;
  assert.deepEqual(await getCommissionRates(), { Bronze: 0.18, Silver: 0.16, Gold: 0.15 });
});

test('browser loads only the public endpoint, deduplicates, and can retry a failure', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  let calls = 0;
  globalThis.fetch = async (url) => {
    calls++;
    assert.equal(url, '/api/commission-rates');
    await new Promise((resolve) => setTimeout(resolve, 5));
    return calls === 1 ? Response.json({ error: 'unavailable' }, { status: 503 })
      : Response.json({ Bronze: 0.2, Silver: 0.16, Gold: 0.12 });
  };
  await Promise.all([
    assert.rejects(loadPublicCommissionRates(), /503/),
    assert.rejects(loadPublicCommissionRates(), /503/),
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(await loadPublicCommissionRates(), { Bronze: 0.2, Silver: 0.16, Gold: 0.12 });
  assert.equal(calls, 2);
  globalThis.fetch = async () => Response.json({ Bronze: 0.2, Silver: 4, Gold: 0.12 });
  await assert.rejects(loadPublicCommissionRates(), /invalid/);
});
