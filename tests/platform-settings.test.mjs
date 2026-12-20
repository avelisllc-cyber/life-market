import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { bookingRestriction, invalidatePlatformSettingsCache, loadFoundingProPromotion, loadPlatformSettings, saveFoundingProPromotion } from '../lib/lifemarket/platform-settings.ts';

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
      return { select() { return this; }, eq() { return this; }, retry() { return this; },
        single: async () => ({ data: null, error: { message: 'unavailable' } }) };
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
                retry() { return this; },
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

test('settings are cached for 30 seconds and invalidation prevents stale in-flight results from repopulating the cache', async (t) => {
  let now = 100000;
  t.mock.method(Date, 'now', () => now);
  let reads = 0;
  let release;
  const client = {
    from() {
      return {
        select() { return this; }, eq() { return this; }, retry() { return this; },
        async single() {
          reads++;
          const value = reads;
          if (value === 3) await new Promise((resolve) => { release = resolve; });
          return { data: { ...settings, announcement: String(value) }, error: null };
        },
      };
    },
  };
  assert.equal((await loadPlatformSettings(client)).announcement, '1');
  now += 29999;
  assert.equal((await loadPlatformSettings(client)).announcement, '1');
  now++;
  assert.equal((await loadPlatformSettings(client)).announcement, '2');
  invalidatePlatformSettingsCache(client);
  const stale = loadPlatformSettings(client);
  invalidatePlatformSettingsCache(client);
  assert.equal((await loadPlatformSettings(client)).announcement, '4');
  release();
  assert.equal((await stale).announcement, '3');
  assert.equal((await loadPlatformSettings(client)).announcement, '4');
  assert.equal(reads, 4);
});

test('transient returned and thrown fetch errors retry once after 250ms and share the retry', async () => {
  for (const kind of ['returned', 'thrown', 'exhausted']) {
    let reads = 0;
    const times = [];
    const client = {
      from() {
        return {
          select() { return this; }, eq() { return this; }, retry() { return this; },
          async single() {
            reads++;
            times.push(performance.now());
            if (reads === 1 || kind === 'exhausted') {
              if (kind === 'thrown') throw new TypeError('Failed to fetch');
              return { data: null, error: { message: 'TypeError: Failed to fetch', details: 'net::ERR_CONNECTION_CLOSED' }, status: 0 };
            }
            return { data: settings, error: null };
          },
        };
      },
    };
    const results = await Promise.allSettled([loadPlatformSettings(client), loadPlatformSettings(client)]);
    assert.equal(reads, 2, kind);
    assert.ok(times[1] - times[0] >= 240, kind);
    if (kind === 'exhausted') {
      assert.ok(results.every((result) => result.status === 'rejected' && /Failed to fetch/.test(result.reason.message)));
    } else {
      assert.ok(results.every((result) => result.status === 'fulfilled'));
    }
  }
});

test('HTTP errors are not retried as connection failures', async () => {
  let reads = 0;
  const client = {
    from() {
      return {
        select() { return this; }, eq() { return this; }, retry() { return this; },
        async single() {
          reads++;
          return { data: null, error: { message: 'Failed to fetch settings: permission denied' }, status: 403 };
        },
      };
    },
  };
  await assert.rejects(loadPlatformSettings(client), /permission denied/);
  assert.equal(reads, 1);
});

test('real Supabase client issues only two GET requests when the connection remains closed', async () => {
  const times = [];
  const client = createClient('https://example.test', 'test-key', {
    auth: { persistSession: false },
    global: {
      fetch: async () => {
        times.push(performance.now());
        throw new TypeError('Failed to fetch');
      },
    },
  });
  const results = await Promise.allSettled([loadPlatformSettings(client), loadPlatformSettings(client)]);
  assert.ok(results.every((result) => result.status === 'rejected' && /Failed to fetch/.test(result.reason.message)));
  assert.equal(times.length, 2);
  assert.ok(times[1] - times[0] >= 240);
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
        retry() { return this; },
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
        update() { return this; }, select() { return this; }, eq() { return this; }, retry() { return this; },
        async single() { return { data: null, error: { message: 'missing column' } }; },
        async maybeSingle() { return { data: null, error: { message: 'permission denied' } }; },
      };
    },
  };
  await assert.rejects(loadFoundingProPromotion(client), /missing column/);
  await assert.rejects(saveFoundingProPromotion(client, false), /permission denied/);
});
