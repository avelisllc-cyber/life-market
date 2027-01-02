import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { isDisplayablePro, loadApprovedMarketplacePros, normalizeEarnedProBadge } from '../lib/lifemarket/pro-display.ts';

registerHooks({
  resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === '@/lib/payout' ? new URL('../lib/payout.ts', import.meta.url).href : specifier, context);
  },
});
const { calculateProBadge } = await import('../lib/lifeMarket.ts');

test('marketplace reads approved Pros and preserves empty results and errors', async () => {
  const calls = [];
  let result = { data: [], error: null };
  const client = {
    from(table) {
      calls.push(['from', table]);
      return {
        select(column) { calls.push(['select', column]); return this; },
        eq(column, value) { calls.push(['eq', column, value]); return this; },
        async order(column, options) { calls.push(['order', column, options]); return result; },
      };
    },
  };
  assert.deepEqual(await loadApprovedMarketplacePros(client), []);
  assert.deepEqual(calls, [
    ['from', 'pros_public'], ['select', '*'], ['eq', 'status', 'approved'],
    ['order', 'full_name', { ascending: true }],
  ]);
  result = { data: [{ id: 'real-pro', status: 'approved' }], error: null };
  assert.deepEqual(await loadApprovedMarketplacePros(client), result.data);
  result = { data: null, error: { message: 'database unavailable' } };
  await assert.rejects(loadApprovedMarketplacePros(client), /database unavailable/);
});

test('overlapping marketplace loads share a request and failures can be retried', async () => {
  let requests = 0;
  let reject = true;
  const client = {
    from() {
      requests++;
      return {
        select() { return this; },
        eq() { return this; },
        async order() {
          await new Promise((resolve) => setTimeout(resolve, 5));
          return reject ? { data: null, error: { message: 'offline' } }
            : { data: [{ id: 'pro-1' }], error: null };
        },
      };
    },
  };
  await Promise.all([
    assert.rejects(loadApprovedMarketplacePros(client), /offline/),
    assert.rejects(loadApprovedMarketplacePros(client), /offline/),
  ]);
  assert.equal(requests, 1);
  reject = false;
  assert.deepEqual(await loadApprovedMarketplacePros(client), [{ id: 'pro-1' }]);
  assert.equal(requests, 2);
});

test('only Pros with a name and a valid positive starting price appear in the marketplace', () => {
  assert.equal(isDisplayablePro({ full_name: 'Local Pro', base_price: 130 }), true);
  assert.equal(isDisplayablePro({ full_name: '  ', base_price: 130 }), false);
  assert.equal(isDisplayablePro({ full_name: null, base_price: 130 }), false);
  for (const price of [null, 0, -1, NaN, Infinity]) {
    assert.equal(isDisplayablePro({ full_name: 'Local Pro', base_price: price }), false);
  }
});

test('an authoritative Gold badge is top tier regardless of local progress', () => {
  const input = {
    completedBookings: 0, cancelledBookings: 0, totalBookings: 0,
    averageRating: 0, reviewCount: 0, profileVerified: false,
    insuranceVerified: false, cslbRequired: false, cslbVerified: false,
  };
  const gold = calculateProBadge({ ...input, currentBadge: 'gold' });
  assert.equal(gold.badge, 'gold');
  assert.equal(gold.nextTier, null);
  assert.equal(gold.progressPercent, 100);
  assert.match(gold.progressText, /Top Tier Reached.*Gold Pro/);
  assert.equal(gold.bookingsNeeded, 0);
  assert.equal(calculateProBadge({ ...input, currentBadge: 'silver' }).nextTier, 'gold');
  assert.equal(calculateProBadge({ ...input, currentBadge: 'bronze' }).nextTier, 'silver');
  assert.equal(calculateProBadge(input).nextTier, 'bronze');
  assert.equal(calculateProBadge({
    ...input, completedBookings: 212, totalBookings: 212, averageRating: 4.9,
    reviewCount: 142, profileVerified: true, insuranceVerified: true,
  }).nextTier, null);
});

test('earned badge tiers accept common naming variations without inventing a tier', () => {
  for (const [tier, variants] of [
    ['gold', ['gold', 'gold_pro', 'goldPro', 'Gold Pro', ' GOLD-PRO ']],
    ['silver', ['silver', 'silver_pro', 'SilverPro', 'Silver Pro']],
    ['bronze', ['bronze', 'bronze_pro', 'BronzePro', 'Bronze Pro']],
  ]) {
    for (const value of variants) assert.equal(normalizeEarnedProBadge(value), tier);
  }
  for (const value of [null, undefined, '', 'none', 'in_progress', 'platinum_pro', 'goldsmith']) {
    assert.equal(normalizeEarnedProBadge(value), null);
  }
});
