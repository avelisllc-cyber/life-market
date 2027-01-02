import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import Stripe from 'stripe';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.webhookTestStripe; } }',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.webhookTestService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy"; export const configuredWebhookSecret = () => globalThis.webhookMissingSecret ? null : "whsec_dummy";',
  '@/lib/lifemarket/admin-refunds': 'export const syncAdminRefund = (...args) => globalThis.webhookSyncRefund(...args);',
  '@/lib/lifemarket/payment-emails': 'export const sendPaymentConfirmationEmails = async () => {};',
  '@/lib/admin-alerts': 'export const sendAdminAlert = async () => true; export const reportUnconfirmedPayment = async () => {};',
  '@/lib/returned-payments': 'export const syncReturnedMoney = async () => {};',
  'server-only': '',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier === '@/lib/cancellation-refunds') {
      return { url: new URL('../lib/cancellation-refunds.ts', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === '@/lib/checkout-reconciliation') {
      return { url: new URL('../lib/checkout-reconciliation.ts', import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { POST } = await import('../app/api/stripe/webhook/route.ts');

test('charge.refunded and refund.updated reconcile admin refunds and report failures for retry', async (t) => {
  t.mock.method(console, 'error', () => {});
  const refund = { id: 're_1', metadata: { admin_refund_operation_id: 'operation-1' } };
  const synced = [];
  globalThis.webhookTestService = {};
  globalThis.webhookSyncRefund = async (stripe, service, item) => { synced.push(item.id); };
  for (const type of ['charge.refunded', 'refund.updated']) {
    const object = type === 'charge.refunded' ? { id: 'ch_1', livemode: false } : refund;
    globalThis.webhookTestStripe = {
      webhooks: { constructEventAsync: async () => ({ type, livemode: false, data: { object } }) },
      refunds: {
        async retrieve() { return refund; },
        async *list() { yield { id: 'external', metadata: {} }; yield refund; },
      },
    };
    const request = { headers: new Headers({ 'stripe-signature': 'test' }), text: async () => '' };
    assert.equal((await POST(request)).status, 200);
    globalThis.webhookSyncRefund = async () => { throw new Error('database unavailable'); };
    assert.equal((await POST(request)).status, 503);
    globalThis.webhookSyncRefund = async (stripe, service, item) => { synced.push(item.id); };
  }
  assert.deepEqual(synced, ['re_1', 're_1']);
});

test('paid and expired checkouts transition pending-payment bookings', async () => {
  for (const type of ['checkout.session.completed', 'checkout.session.expired']) {
    const session = {
      id: 'cs_test_1', payment_status: 'paid', status: 'complete', mode: 'payment', livemode: false, currency: 'usd', amount_total: 10500,
      metadata: { booking_id: 'booking-1', booking_code: 'LM-1' }, payment_intent: 'pi_test_1',
    };
    globalThis.webhookTestStripe = { webhooks: { constructEventAsync: async () => ({ type, livemode: false, data: { object: session } }) } };
    let update;
    let statuses;
    const filters = [];
    globalThis.webhookTestService = {
      from() {
        return {
          select() { return this; }, eq(field, value) { filters.push([field, value]); return this; },
          in(field, values) { assert.equal(field, 'status'); statuses = values; return this; },
          update(value) { update = value; return this; },
          async maybeSingle() {
            return { data: update ? { id: 'booking-1' } : {
              id: 'booking-1', code: 'LM-1', status: 'pending_payment', payment_status: 'pending',
              stripe_checkout_session_id: 'cs_test_1', total_amount: 105,
              preferred_date: '2026-12-20', preferred_time_slot: 'morning',
            }, error: null };
          },
          then(resolve) { resolve({ error: null }); },
        };
      },
    };
    const response = await POST({ headers: new Headers({ 'stripe-signature': 'test' }), text: async () => '' });
    assert.equal(response.status, 200);
    assert.ok(statuses.includes('pending_payment'));
    assert.ok(filters.some(([field, value]) => field === 'code' && value === 'LM-1'));
    assert.equal(update.status, type === 'checkout.session.completed' ? 'confirmed' : 'cancelled');
    if (type === 'checkout.session.completed') {
      assert.equal(update.payment_status, 'paid');
      assert.equal(update.hold_expires_at, null);
    }
  }
});

test('webhook verifies real signed raw payloads and rejects changed payloads', async (t) => {
  t.mock.method(console, 'error', () => {});
  globalThis.webhookTestService = {};
  const stripe = new Stripe('sk_test_example');
  globalThis.webhookTestStripe = stripe;
  const payload = JSON.stringify({ type: 'customer.created', livemode: false, data: { object: {} } });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: 'whsec_dummy' });
  const request = (body) => ({ headers: new Headers({ 'stripe-signature': signature }), text: async () => body });
  assert.equal((await POST(request(payload))).status, 200);
  assert.equal((await POST(request(payload + ' '))).status, 400);
});

test('missing webhook configuration is named in server logs', async (t) => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  globalThis.webhookTestService = {};
  globalThis.webhookMissingSecret = true;
  t.after(() => { delete globalThis.webhookMissingSecret; });
  const response = await POST({ headers: new Headers(), text: async () => '' });
  assert.equal(response.status, 503);
  assert.match(JSON.stringify(errors), /STRIPE_WEBHOOK_SECRET/);
});

test('invalid signatures are logged without exposing the payload or signature', async (t) => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  globalThis.webhookTestService = {};
  globalThis.webhookTestStripe = { webhooks: { constructEventAsync: async () => {
    throw new Error('No signatures found matching the expected signature for payload.\nprivate payload');
  } } };
  const response = await POST({ headers: new Headers({ 'stripe-signature': 'private signature' }), text: async () => 'private payload' });
  assert.equal(response.status, 400);
  assert.match(JSON.stringify(errors), /signature mismatch/);
  assert.doesNotMatch(JSON.stringify(errors), /private/);
});

test('webhook logs the full database update error and returns 503 for retry', async (t) => {
  const errors = [];
  t.mock.method(console, 'error', (...args) => errors.push(args));
  const session = {
    id: 'cs_test_1', payment_status: 'paid', status: 'complete', mode: 'payment', livemode: false,
    currency: 'usd', amount_total: 10500, metadata: { booking_id: 'booking-1', booking_code: 'LM-1' },
  };
  globalThis.webhookTestStripe = { webhooks: { constructEventAsync: async () => ({
    type: 'checkout.session.completed', livemode: false, data: { object: session },
  }) } };
  let dbError;
  globalThis.webhookTestService = {
    from() {
      let updated = false;
      return {
        select() { return this; }, eq() { return this; }, in() { return this; },
        update() { updated = true; return this; },
        async maybeSingle() {
          return updated ? { data: null, error: dbError } : { data: {
            id: 'booking-1', code: 'LM-1', status: 'pending_payment', payment_status: 'pending',
            stripe_checkout_session_id: 'cs_test_1', total_amount: 105,
          }, error: null };
        },
      };
    },
  };
  for (const error of [
    { code: '42703', message: 'missing column', details: 'migration required' },
    { code: '23514', message: 'violates check constraint "bookings_status_check"' },
  ]) {
    dbError = error;
    const response = await POST({ headers: new Headers({ 'stripe-signature': 'test' }), text: async () => '' });
    assert.equal(response.status, 503);
    assert.ok(errors.some((args) => args.includes(dbError)));
  }
});
