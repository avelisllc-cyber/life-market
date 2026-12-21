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

const { getCommissionRates, getCommissionRatesSource, invalidateCommissionRatesCache } = await import('../lib/supabase/commission-rates.ts');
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

const DEFAULTS = { Bronze: 0.18, Silver: 0.16, Gold: 0.15 };

test('public endpoint returns only configured rates using the server client', async () => {
  invalidateCommissionRatesCache();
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
  assert.equal(response.headers.get('x-commission-rates-source'), 'live');
  assert.equal(getCommissionRatesSource(), 'live');
  assert.deepEqual(await response.json(), { Bronze: 0.2, Silver: 0.16, Gold: 0.12 });
});

test('service permission errors fall back to defaults and log the underlying error', async (t) => {
  invalidateCommissionRatesCache();
  const originalError = console.error;
  const errors = [];
  t.after(() => { console.error = originalError; });
  console.error = (...args) => errors.push(args.join(' '));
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
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-commission-rates-source'), 'default');
  assert.deepEqual(await response.json(), DEFAULTS);
  assert.match(String(errors[0]), /commission-settings read failed/);
  assert.match(String(errors[0]), /client=service_role/);
  assert.match(String(errors[0]), /code=42501/);
  assert.match(String(errors[0]), /message=permission denied/);
  assert.match(String(errors[0]), /details=Grant SELECT/);
  assert.match(String(errors[0]), /env=configured/);
});

test('anonymous server read failures fall back to defaults and log the underlying error', async (t) => {
  invalidateCommissionRatesCache();
  const originalError = console.error;
  const errors = [];
  t.after(() => { console.error = originalError; });
  console.error = (...args) => errors.push(args.join(' '));
  globalThis.commissionTestServiceClient = null;
  globalThis.commissionTestAnonClient = clientWith({ data: null, error: { message: 'permission denied' } });
  const response = await GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-commission-rates-source'), 'default');
  assert.deepEqual(await response.json(), DEFAULTS);
  assert.match(String(errors[0]), /anonymous/);
  assert.match(String(errors[0]), /message=permission denied/);

  // A subsequent successful read still works and updates the live source.
  globalThis.commissionTestAnonClient = clientWith({
    data: [{ tier: 'Silver', commission_rate: 0.13 }],
    error: null,
  });
  assert.deepEqual(await getCommissionRates(), { Bronze: 0.18, Silver: 0.13, Gold: 0.15 });
  assert.equal(getCommissionRatesSource(), 'live');

  // Missing env falls back to defaults.
  globalThis.commissionTestEnvironment = null;
  assert.deepEqual(await getCommissionRates(), DEFAULTS);
  assert.equal(getCommissionRatesSource(), 'default');
});

test('last known good cache serves stale rates when the DB is transiently unavailable', async (t) => {
  invalidateCommissionRatesCache();
  globalThis.commissionTestEnvironment = { url: 'https://example.test', anonKey: 'key' };
  const originalError = console.error;
  const errors = [];
  t.after(() => { console.error = originalError; });
  console.error = (...args) => errors.push(args.join(' '));
  globalThis.commissionTestServiceClient = null;
  globalThis.commissionTestAnonClient = clientWith({
    data: [{ tier: 'Gold', commission_rate: 0.11 }],
    error: null,
  });
  assert.deepEqual(await getCommissionRates(), { Bronze: 0.18, Silver: 0.16, Gold: 0.11 });
  assert.equal(getCommissionRatesSource(), 'live');

  // Now the DB fails; within the TTL the cache should serve the last good rates.
  globalThis.commissionTestAnonClient = clientWith({ data: null, error: { message: 'connection timeout' } });
  const rates = await getCommissionRates();
  assert.equal(getCommissionRatesSource(), 'cache');
  assert.deepEqual(rates, { Bronze: 0.18, Silver: 0.16, Gold: 0.11 });
  assert.match(String(errors[0]), /connection timeout/);
});

test('browser resolves to defaults on fetch/timeout failure and can retry', async (t) => {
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
  // A 503 from the server no longer throws; it resolves to defaults.
  const first = await loadPublicCommissionRates();
  assert.deepEqual(first, DEFAULTS);
  assert.equal(calls, 1);
  // The next call retries the server.
  const second = await loadPublicCommissionRates();
  assert.deepEqual(second, { Bronze: 0.2, Silver: 0.16, Gold: 0.12 });
  assert.equal(calls, 2);
});

test('browser preserves validation and falls back to defaults on an invalid response', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  globalThis.fetch = async () => Response.json({ Bronze: 0.2, Silver: 4, Gold: 0.12 });
  const result = await loadPublicCommissionRates();
  assert.deepEqual(result, DEFAULTS);
});
