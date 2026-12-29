import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { developmentHoldCleanupEnabled, scheduleDevelopmentHoldCleanup } from '../lib/booking-cron.ts';

const mocks = {
  '@/lib/stripe-config': 'export const configuredStripeKey = () => globalThis.readinessKey; export const configuredWebhookSecret = () => globalThis.readinessWebhook;',
  '@/lib/supabase/env': 'export const getSupabaseEnvironment = () => globalThis.readinessEnvironment;',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.readinessService;',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier === '@/lib/booking-cron') return { url: new URL('../lib/booking-cron.ts', import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { checkoutReadiness } = await import('../lib/checkout-readiness.ts');

test('readiness permits only test-mode development fallback and still requires webhook and service credentials', (t) => {
  const names = ['NODE_ENV', 'BOOKING_CRON_SECRET', 'SUPABASE_SERVICE_ROLE_KEY', 'NEXT_PUBLIC_APP_URL'];
  const before = Object.fromEntries(names.map((name) => [name, process.env[name]]));
  t.after(() => {
    for (const name of names) {
      if (before[name] === undefined) delete process.env[name];
      else process.env[name] = before[name];
    }
  });
  process.env.NODE_ENV = 'development';
  delete process.env.BOOKING_CRON_SECRET;
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-role';
  process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
  globalThis.readinessKey = 'sk_test_valid';
  globalThis.readinessWebhook = 'whsec_valid';
  globalThis.readinessEnvironment = { url: 'https://example.test', anonKey: 'key' };
  globalThis.readinessService = {};
  assert.equal(developmentHoldCleanupEnabled(globalThis.readinessKey), true);
  assert.equal(checkoutReadiness().ready, true);
  assert.match(checkoutReadiness().warning, /Development only/);
  globalThis.readinessWebhook = null;
  globalThis.readinessService = null;
  assert.deepEqual(checkoutReadiness().missing, ['SUPABASE_SERVICE_ROLE_KEY', 'STRIPE_WEBHOOK_SECRET']);
  globalThis.readinessWebhook = 'whsec_valid';
  globalThis.readinessService = {};
  globalThis.readinessKey = 'sk_live_valid';
  assert.deepEqual(checkoutReadiness().missing, ['BOOKING_CRON_SECRET']);
  globalThis.readinessKey = 'sk_test_valid';
  process.env.NODE_ENV = 'production';
  process.env.NEXT_PUBLIC_APP_URL = 'http://localhost:3000';
  assert.deepEqual(checkoutReadiness().missing, ['NEXT_PUBLIC_APP_URL (must be https in production)', 'BOOKING_CRON_SECRET']);
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  assert.deepEqual(checkoutReadiness().missing, ['BOOKING_CRON_SECRET']);
  process.env.BOOKING_CRON_SECRET = 'a'.repeat(32);
  assert.equal(checkoutReadiness().ready, true);
  globalThis.readinessKey = null;
  assert.equal(checkoutReadiness().mode, 'preview');
  assert.deepEqual(checkoutReadiness().missing, ['STRIPE_SECRET_KEY']);
});

test('development cleanup retries failures and deduplicates a scheduled booking', async (t) => {
  const original = globalThis.setTimeout;
  const timers = [];
  t.after(() => { globalThis.setTimeout = original; });
  globalThis.setTimeout = (callback, delay) => {
    const timer = { callback, delay, unref() {} };
    timers.push(timer);
    return timer;
  };
  let calls = 0;
  const cleanup = async () => ({ failures: ++calls === 1 ? 1 : 0 });
  scheduleDevelopmentHoldCleanup('dev-test', new Date(Date.now() - 5000).toISOString(), cleanup);
  scheduleDevelopmentHoldCleanup('dev-test', new Date().toISOString(), cleanup);
  assert.equal(timers.length, 1);
  timers[0].callback();
  await Promise.resolve();
  assert.equal(timers.length, 2);
  assert.equal(timers[1].delay, 125000);
  timers[1].callback();
  await Promise.resolve();
  assert.equal(calls, 2);
});
