import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { bookingWorld, ID } from './helpers/booking-fakes.mjs';

// No real Stripe or Supabase is used anywhere in this file.
const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe { constructor() { return globalThis.bookingStripe; } }',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.bookingService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy";',
  '@/lib/admin-alerts': 'export const sendAdminAlert = async () => true; export const reportUnconfirmedPayment = async () => {};',
};
const sources = {
  '@/lib/booking-holds': '../lib/booking-holds.ts',
  '@/lib/cancellation-refunds': '../lib/cancellation-refunds.ts',
  '@/lib/lifemarket/cancellation': '../lib/lifemarket/cancellation.ts',
  '@/lib/lifemarket/availability': '../lib/lifemarket/availability.ts',
  '@/lib/lifemarket/disputes': '../lib/lifemarket/disputes.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in sources) return { url: new URL(sources[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { POST } = await import('../app/api/bookings/cancel/route.ts');
const { syncCancellationRefund } = await import('../lib/cancellation-refunds.ts');

// The appointment in the fake world starts 2027-01-10 08:00 in Los Angeles.
const EARLY = '2027-01-05T12:00:00Z';
const LATE = '2027-01-09T20:00:00Z';
const STARTED = '2027-01-10T16:00:00Z';

async function cancel(user, body) {
  const request = {
    headers: new Headers({ authorization: `Bearer ${user}` }),
    json: async () => ({ bookingId: ID, ...body }),
  };
  const response = await POST(request);
  return { status: response.status, body: await response.json() };
}

function setup(t, now, changes = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  t.mock.method(console, 'error', () => {});
  const world = bookingWorld(changes);
  globalThis.bookingService = world.service;
  globalThis.bookingStripe = world.stripe;
  return world;
}

test('a customer cancelling 24 hours or more ahead gets everything back', async (t) => {
  const world = setup(t, EARLY);
  const result = await cancel('customer', { role: 'customer', expectedRefundCents: 10000 });
  assert.equal(result.status, 200);
  assert.equal(world.booking.status, 'cancelled');
  assert.equal(world.booking.cancelled_by, 'customer');
  assert.equal(world.booking.payment_status, 'refunded');
  assert.equal(world.booking.refunded_amount, 100);
  assert.deepEqual(world.refunds.map((refund) => refund.amount), [10000]);
  assert.equal(world.tables.provider_payouts.length, 0);
  assert.equal(world.tables.pros[0].cancelled_jobs, 0);
});

test('a late customer cancellation keeps 25% and lists the Pro share for manual payment', async (t) => {
  const world = setup(t, LATE);
  const result = await cancel('customer', { role: 'customer', expectedRefundCents: 7500 });
  assert.equal(result.status, 200);
  assert.equal(world.booking.cancellation_fee, 25);
  assert.equal(world.booking.refunded_amount, 75);
  assert.equal(world.booking.payment_status, 'paid');
  const [payout] = world.tables.provider_payouts;
  assert.equal(payout.status, 'on_hold');
  assert.equal(payout.gross_amount_cents, 2500);
  assert.equal(payout.net_amount_cents, 2000);
  assert.equal(payout.platform_fee_cents, 500);
});

test('a Pro cancellation refunds in full and counts against the Pro', async (t) => {
  const world = setup(t, LATE);
  const result = await cancel('pro-user', { role: 'pro', expectedRefundCents: 10000 });
  assert.equal(result.status, 200);
  assert.equal(world.booking.refunded_amount, 100);
  assert.equal(world.booking.cancellation_fee, 0);
  assert.equal(world.tables.pros[0].cancelled_jobs, 1);
});

test('nothing is cancelled when the confirmed amount is out of date', async (t) => {
  const world = setup(t, LATE);
  const result = await cancel('customer', { role: 'customer', expectedRefundCents: 10000 });
  assert.equal(result.status, 409);
  assert.equal(result.body.code, 'QUOTE_CHANGED');
  assert.equal(result.body.refundCents, 7500);
  assert.equal(world.booking.status, 'confirmed');
  assert.equal(world.refunds.length, 0);
});

for (const [name, now, changes, user, role] of [
  ['after the start', STARTED, {}, 'customer', 'customer'],
  ['after a completion confirmation', EARLY, { status: 'pending_confirmation', customer_completed_at: EARLY }, 'customer', 'customer'],
  ['with an open dispute', EARLY, { dispute: 'Submitted' }, 'customer', 'customer'],
  ['by someone else', EARLY, {}, 'stranger', 'customer'],
  ['by a customer posing as the Pro', EARLY, {}, 'customer', 'pro'],
]) {
  test(`cancellation is refused ${name}`, async (t) => {
    const world = setup(t, now, changes);
    const before = world.booking.status;
    const result = await cancel(user, { role, expectedRefundCents: 10000 });
    assert.ok([403, 409].includes(result.status), String(result.status));
    assert.equal(world.booking.status, before);
    assert.equal(world.refunds.length, 0);
  });
}

test('a failed refund can be retried and is sent only once', async (t) => {
  const world = setup(t, LATE);
  world.failRefunds = true;
  const first = await cancel('customer', { role: 'customer', expectedRefundCents: 7500 });
  assert.equal(first.status, 502);
  assert.equal(first.body.cancelled, true);
  assert.equal(world.booking.status, 'cancelled');
  assert.equal(world.booking.refunded_amount, 0);

  world.failRefunds = false;
  // The stored fee is used, whatever time the retry happens.
  assert.equal((await cancel('customer', { role: 'customer' })).status, 200);
  assert.equal((await cancel('customer', { role: 'customer' })).status, 200);
  assert.deepEqual(world.refunds.map((refund) => refund.amount), [7500]);
  assert.equal(world.booking.refunded_amount, 75);
  assert.equal(world.tables.provider_payouts.length, 1);
});

test('an unpaid booking closes its checkout and is cancelled without a refund', async (t) => {
  const world = setup(t, EARLY, {
    status: 'pending_payment', payment_status: 'pending', stripe_payment_intent_id: null,
    stripe_checkout_session_id: 'cs_1', hold_expires_at: '2027-01-05T12:10:00.000Z',
  });
  const result = await cancel('customer', { role: 'customer' });
  assert.equal(result.status, 200);
  assert.equal(world.session.status, 'expired');
  assert.equal(world.booking.status, 'cancelled');
  assert.equal(world.booking.cancelled_by, 'customer');
  assert.equal(world.refunds.length, 0);
});

test('a refund that later fails is not left recorded, and a later admin refund is not lowered', async (t) => {
  const world = setup(t, LATE, { status: 'cancelled', refunded_amount: 75 });
  const refund = { id: 're_1', amount: 7500, payment_intent: 'pi_1', status: 'failed', metadata: { cancellation_booking_id: ID } };
  await syncCancellationRefund(world.service, refund);
  assert.equal(world.booking.refunded_amount, 0);

  world.booking.refunded_amount = 100;
  await syncCancellationRefund(world.service, { ...refund, status: 'succeeded' });
  assert.equal(world.booking.refunded_amount, 100);
});
