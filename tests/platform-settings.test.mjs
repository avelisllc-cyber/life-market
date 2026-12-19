import assert from 'node:assert/strict';
import test from 'node:test';
import { bookingRestriction, loadFoundingProPromotion, loadPlatformSettings, saveFoundingProPromotion } from '../lib/lifemarket/platform-settings.ts';

const settings = {
  maintenance: false,
  announcement: '',
  announcement_enabled: false,
  disabled_categories: [],
  active_zips: [],
};

test('maintenance and configured service restrictions block new bookings', () => {
  assert.match(bookingRestriction({ ...settings, maintenance: true }, 'plumbing', '90012'), /maintenance/);
  assert.match(bookingRestriction({ ...settings, disabled_categories: ['plumbing'] }, 'plumbing', '90012'), /category/);
  assert.match(bookingRestriction({ ...settings, active_zips: ['90028'] }, 'plumbing', '90012'), /ZIP/);
  assert.equal(bookingRestriction({ ...settings, active_zips: ['90012'] }, 'plumbing', '90012'), null);
  assert.equal(bookingRestriction(settings, 'plumbing', '90012'), null);
});

test('settings failures are reported instead of allowing bookings', async () => {
  const client = {
    from() {
      return { select() { return { eq() { return { single: async () => ({ data: null, error: { message: 'unavailable' } }) }; } }; } };
    },
  };
  await assert.rejects(loadPlatformSettings(client), /unavailable/);
});

test('platform settings and promotion reads share one in-flight request', async () => {
  let reads = 0;
  const data = {
    ...settings,
    founding_pro_promotion_enabled: true,
  };
  const client = {
    from() {
      return {
        select() {
          return {
            eq() {
              return {
                async single() {
                  reads += 1;
                  await new Promise((resolve) => setTimeout(resolve, 5));
                  return { data, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const [loadedSettings, promotion, secondSettings] = await Promise.all([
    loadPlatformSettings(client),
    loadFoundingProPromotion(client),
    loadPlatformSettings(client),
  ]);
  assert.equal(reads, 1);
  assert.deepEqual(loadedSettings, settings);
  assert.deepEqual(secondSettings, settings);
  assert.equal(promotion, true);
});

test('promotion setting persists both values and reloads from platform settings', async () => {
  let enabled = true;
  const calls = [];
  const client = {
    from(table) {
      calls.push(['from', table]);
      return {
        update(patch) { calls.push(['update', patch]); enabled = patch.founding_pro_promotion_enabled; return this; },
        select(column) { calls.push(['select', column]); return this; },
        eq(column, value) { calls.push(['eq', column, value]); return this; },
        async single() { return { data: { founding_pro_promotion_enabled: enabled }, error: null }; },
        async maybeSingle() { return { data: { founding_pro_promotion_enabled: enabled }, error: null }; },
      };
    },
  };
  assert.equal(await loadFoundingProPromotion(client), true);
  assert.equal(await saveFoundingProPromotion(client, false), false);
  assert.equal(await loadFoundingProPromotion(client), false);
  assert.equal(await saveFoundingProPromotion(client, true), true);
  assert.equal(await loadFoundingProPromotion(client), true);
  assert.ok(calls.some((call) => call[0] === 'eq' && call[1] === 'id' && call[2] === 1));
  assert.ok(calls.some((call) => call[0] === 'from' && call[1] === 'platform_settings'));
});

test('promotion setting reports missing columns and denied writes', async () => {
  const client = {
    from() {
      return {
        update() { return this; }, select() { return this; }, eq() { return this; },
        async single() { return { data: null, error: { message: 'missing column' } }; },
        async maybeSingle() { return { data: null, error: { message: 'permission denied' } }; },
      };
    },
  };
  await assert.rejects(loadFoundingProPromotion(client), /missing column/);
  await assert.rejects(saveFoundingProPromotion(client, false), /permission denied/);
});
