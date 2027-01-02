import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { bookingWorld, ID } from './helpers/booking-fakes.mjs';

const mocks = {
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'next/headers': 'export const cookies = async () => ({ getAll: () => [] });',
  '@supabase/ssr': 'export const createServerClient = () => null;',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.bookingService;',
  '@/lib/supabase/env': 'export const getSupabaseEnvironment = () => null;',
};
const sources = {
  '@/lib/lifemarket/cancellation': '../lib/lifemarket/cancellation.ts',
  '@/lib/lifemarket/availability': '../lib/lifemarket/availability.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in sources) return { url: new URL(sources[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { POST } = await import('../app/api/bookings/complete/route.ts');

// The service date in the fake world is 2027-01-10.
const DAY_BEFORE = '2027-01-10T07:59:00Z';
const SERVICE_DAY = '2027-01-10T08:00:00Z';

async function confirm(user, role, extra = {}) {
  const response = await POST({
    headers: new Headers({ authorization: `Bearer ${user}` }),
    json: async () => ({ bookingId: ID, role, ...extra }),
  });
  return { status: response.status, body: await response.json() };
}

function setup(t, now, changes = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(now) });
  const world = bookingWorld(changes);
  globalThis.bookingService = world.service;
  return world;
}

for (const [first, second] of [
  [['customer', 'customer'], ['pro-user', 'pro']],
  [['pro-user', 'pro'], ['customer', 'customer']],
]) {
  test(`${first[1]} confirming first leaves the other side able to finish the job`, async (t) => {
    const world = setup(t, SERVICE_DAY);
    const one = await confirm(...first);
    assert.equal(one.status, 200);
    assert.equal(one.body.status, 'pending_confirmation');
    assert.equal(world.booking.status, 'pending_confirmation');

    const two = await confirm(...second);
    assert.equal(two.status, 200);
    assert.equal(two.body.status, 'completed');
    assert.equal(world.booking.status, 'completed');
  });
}

test('nobody can confirm before the service date', async (t) => {
  const world = setup(t, DAY_BEFORE);
  for (const who of [['pro-user', 'pro'], ['customer', 'customer']]) {
    const result = await confirm(...who);
    assert.equal(result.status, 409);
    assert.match(result.body.error, /service date/);
  }
  assert.equal(world.booking.status, 'confirmed');
});

test('a Pro cannot restart the 72 hour window by confirming twice', async (t) => {
  const world = setup(t, SERVICE_DAY);
  await confirm('pro-user', 'pro');
  const marked = world.booking.marked_done_at;
  assert.equal((await confirm('pro-user', 'pro')).status, 409);
  assert.equal(world.booking.marked_done_at, marked);
});

test('a review sent while confirming is ignored', async (t) => {
  const world = setup(t, SERVICE_DAY);
  assert.equal((await confirm('customer', 'customer', { rating: 5, comment: 'Great' })).status, 200);
  assert.equal(world.booking.customer_rating, undefined);
  assert.equal(world.tables.reviews, undefined);
});

test('a cancelled booking cannot be completed', async (t) => {
  const world = setup(t, SERVICE_DAY, { status: 'cancelled' });
  assert.equal((await confirm('pro-user', 'pro')).status, 409);
  assert.equal((await confirm('customer', 'customer')).status, 409);
  assert.equal(world.booking.status, 'cancelled');
});
