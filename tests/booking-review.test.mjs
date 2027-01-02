import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { bookingWorld, ID } from './helpers/booking-fakes.mjs';

// No real Supabase is used anywhere in this file.
const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.bookingService;',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { POST } = await import('../app/api/bookings/review/route.ts');

async function review(user, changes = {}) {
  const response = await POST({
    headers: new Headers(user ? { authorization: `Bearer ${user}` } : {}),
    json: async () => ({ bookingId: ID, rating: 4, comment: '  Good work  ', ...changes }),
  });
  return { status: response.status, body: await response.json() };
}

function setup(changes = {}) {
  const world = bookingWorld({
    status: 'completed', pro_id: null, category: 'Cleaning', customer_name: 'Sam', ...changes,
  });
  globalThis.bookingService = world.service;
  return world;
}

const reviews = (world) => world.tables.reviews ?? [];

test('the customer of a completed and paid booking can review it', async () => {
  const world = setup();
  const result = await review('customer');
  assert.equal(result.status, 200);
  assert.equal(reviews(world).length, 1);
  assert.deepEqual(reviews(world)[0], {
    id: 'review-LM-1', booking_id: ID, booking_code: 'LM-1', customer_id: 'customer',
    provider_id: 'pro-1', reviewer_name: 'Sam', rating: 4, service: 'Cleaning', comment: 'Good work',
  });
  assert.equal(world.booking.customer_rating, 4);
  assert.equal(world.booking.customer_review, 'Good work');
});

test('a booking can be reviewed only once, and the first review is kept', async () => {
  const world = setup();
  await review('customer');
  const again = await review('customer', { rating: 1, comment: 'Changed my mind' });
  assert.equal(again.status, 409);
  assert.match(again.body.error, /already reviewed/);
  assert.equal(again.body.customer_rating, 4);
  assert.equal(reviews(world).length, 1);
  assert.equal(world.booking.customer_review, 'Good work');
});

test('two requests at the same moment save one review', async () => {
  const world = setup();
  const results = await Promise.all([review('customer'), review('customer')]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);
  assert.equal(reviews(world).length, 1);
});

test('sending again repairs a missing copy on the booking', async () => {
  const world = setup();
  await review('customer');
  world.booking.customer_rating = null;
  world.booking.customer_review = null;
  await review('customer', { rating: 1 });
  assert.equal(world.booking.customer_rating, 4);
  assert.equal(world.booking.customer_review, 'Good work');
});

test('only the customer of the booking can review it', async () => {
  const world = setup();
  assert.equal((await review('pro-user')).status, 403);
  assert.equal((await review('someone-else')).status, 403);
  assert.equal((await review(null)).status, 401);
  assert.equal(reviews(world).length, 0);
});

for (const changes of [
  { status: 'confirmed' },
  { status: 'pending_confirmation' },
  { status: 'cancelled' },
  { payment_status: 'pending' },
  { payment_status: 'refunded' },
]) {
  test(`no review when ${JSON.stringify(changes)}`, async () => {
    const world = setup(changes);
    assert.equal((await review('customer')).status, 409);
    assert.equal(reviews(world).length, 0);
    assert.equal(world.booking.customer_rating, undefined);
  });
}

test('a rating of 1 to 5 and a short comment are required', async () => {
  const world = setup();
  for (const changes of [
    { rating: 0 }, { rating: 6 }, { rating: 4.5 }, { rating: '5' },
    { comment: '   ' }, { comment: 'a'.repeat(501) }, { bookingId: 'LM-1' },
  ]) {
    assert.equal((await review('customer', changes)).status, 400, JSON.stringify(changes));
  }
  assert.equal(reviews(world).length, 0);
});
