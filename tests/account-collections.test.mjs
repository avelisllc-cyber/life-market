import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { createClient } from '@supabase/supabase-js';
import { loadAccountProfile } from '../lib/supabase/account-profile.ts';

const mocks = {
  '@/lib/supabaseClient': 'export const isSupabaseConfigured = true; export const getSupabaseClient = () => globalThis.accountTestClient;',
  '@/lib/lifeMarket': 'export const maskContactDetails = value => value;',
  '@/lib/lifemarket/availability': 'export const ALL_WEEKDAYS = [];',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/lifemarket/booking-display' || specifier === '@/lib/lifemarket/pro-bookings') {
      return { url: new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, shortCircuit: true };
    }
    if (specifier in mocks) {
      return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { loadBookings, loadSavedAddresses, loadNotifications, saveBooking, saveNotification, syncLocalCustomerData,
  markRemoteNotificationRead, deleteRemoteReadNotifications } =
  await import('../lib/dataService.ts');

test('booking inserts preserve a finite total and report successful Supabase persistence', async () => {
  const calls = [];
  let insertError = null;
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from(table) {
      assert.equal(table, 'bookings');
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { return { data: null, error: null }; },
        async insert(fields) { calls.push(fields); return { error: insertError }; },
      };
    },
  };
  const booking = {
    code: 'LM-test', providerId: '01234567-89ab-4cde-8f01-23456789abcd',
    providerName: 'Test Pro', category: 'home-cleaning', date: '2026-12-20',
    timeSlot: 'morning', hours: 2, addOns: [], totalAmount: 46.2,
    status: 'Pending Pro Confirmation', preChecklist: [], postChecklist: [],
  };
  for (const invalid of [NaN, Infinity, -Infinity, undefined, null, -1, '46.2']) {
    const result = await saveBooking({ ...booking, totalAmount: invalid }, false);
    assert.equal(result.ok, false);
    assert.match(result.error, /valid non-negative number/);
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(await saveBooking(booking, false), { ok: true, mode: 'supabase' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].total_amount, 46.2);
  assert.equal(calls[0].provider_id, booking.providerId);
  const textProvider = { ...booking, providerId: 'approved-pro-42' };
  assert.deepEqual(await saveBooking(textProvider, false), { ok: true, mode: 'supabase' });
  assert.equal(calls[1].provider_id, textProvider.providerId);
  insertError = { message: 'insert rejected' };
  const failed = await saveBooking(booking, false);
  assert.equal(failed.ok, false);
  assert.equal(failed.mode, 'local');
  assert.equal(failed.error, 'insert rejected');
  // The database no longer lets the browser create bookings: keep it local without a sync error.
  insertError = { code: '42501', message: 'permission denied for table bookings' };
  assert.deepEqual(await saveBooking(booking, false), { ok: true, mode: 'local' });
});

test('sync reconciles an owned pending payment reservation without updating its locked slot', async () => {
  let updates = 0;
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    from() {
      let updated = false;
      return {
        select() { return this; }, eq() { return this; },
        update() { updates++; updated = true; return this; },
        async maybeSingle() { return { data: updated ? { id: 'booking-1' } : {
          id: 'booking-1', code: 'LM-checkout-sync', customer_id: 'account-a',
          provider_id: 'pro-1', status: 'pending_payment', payment_status: 'pending',
        }, error: null }; },
      };
    },
  };
  const result = await saveBooking({
    code: 'LM-checkout-sync', providerId: 'pro-1', providerName: 'Test Pro',
    category: 'cleaning', date: '2026-12-20', timeSlot: 'morning',
    hours: 2, addOns: [], totalAmount: 105, status: 'Pending Pro Confirmation',
    preChecklist: [], postChecklist: [],
  }, false);
  assert.equal(result.ok, true);
  assert.equal(result.data.pendingPayment, true);
  assert.equal(updates, 0);
});

test('a conflict recheck restores the customer’s own hold but not another customer’s hold', async (t) => {
  const oldWindow = globalThis.window;
  t.after(() => { globalThis.window = oldWindow; });
  const booking = {
    code: 'LM-own-hold', providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', hours: 2, addOns: [], totalAmount: 105,
    status: 'Pending Pro Confirmation', messages: [], preChecklist: [], postChecklist: [],
  };
  for (const owner of ['account-a', 'account-b']) {
    const records = new Map([['life-market-bookings', JSON.stringify([booking])]]);
    globalThis.window = {
      localStorage: {
        getItem: (key) => records.get(key) ?? null,
        setItem: (key, value) => records.set(key, value),
      },
    };
    let lookups = 0;
    let updates = 0;
    globalThis.accountTestClient = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
      from() {
        let updating = false;
        return {
          select() { return this; }, eq() { return this; },
          update() { updating = true; updates++; return this; },
          async maybeSingle() {
            if (updating) return { data: null, error: { message: 'pro_slot_blocked' }, status: 409 };
            lookups++;
            return { data: {
              id: 'remote-id', code: booking.code, customer_id: owner, provider_id: booking.providerId,
              status: lookups === 1 ? 'pending' : 'pending_payment', payment_status: 'pending',
            }, error: null };
          },
        };
      },
    };
    const result = await saveBooking(booking, false);
    assert.equal(updates, 1);
    if (owner === 'account-a') {
      assert.equal(result.ok, true);
      assert.equal(result.data.pendingPayment, true);
      assert.equal(JSON.parse(records.get('life-market-bookings'))[0].code, booking.code);
    } else {
      assert.equal(result.conflict, true);
      assert.deepEqual(JSON.parse(records.get('life-market-bookings')), []);
    }
  }
});

test('slot conflicts leave the sync queue and confirmed matches are reconciled', async (t) => {
  const booking = {
    code: 'LM-conflict', providerId: 'pro-1', providerName: 'Test Pro',
    category: 'cleaning', date: '2026-12-20', timeSlot: 'morning',
    alternateDate: '', alternateTimeSlot: '', hours: 2, addOns: [],
    totalAmount: 46.2, status: 'Pending Pro Confirmation',
    createdAt: '2026-12-01T00:00:00Z', messages: [], preChecklist: [], postChecklist: [],
  };
  const remote = {
    id: 'remote-id', code: booking.code, provider_id: booking.providerId,
    provider_name: booking.providerName, category: booking.category,
    preferred_date: booking.date, preferred_time_slot: booking.timeSlot,
    accepted_date: booking.date, accepted_time_slot: booking.timeSlot,
    status: 'confirmed', total_amount: 46.2, customer_id: 'account-a',
  };
  const originalWindow = globalThis.window;
  const originalCustomEvent = globalThis.CustomEvent;
  t.after(() => {
    globalThis.window = originalWindow;
    globalThis.CustomEvent = originalCustomEvent;
  });
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };

  for (const scenario of ['confirmed', 'paid', 'already-confirmed', 'already-paid', 'taken', 'lookup-error', 'update-conflict', 'unique-code', 'http-conflict']) {
    const records = new Map([['life-market-bookings', JSON.stringify([booking])]]);
    const events = [];
    globalThis.window = {
      localStorage: {
        getItem: (key) => records.get(key) ?? null,
        setItem: (key, value) => records.set(key, value),
      },
      dispatchEvent: (event) => events.push(event),
    };
    let lookups = 0;
    let inserts = 0;
    let updates = 0;
    globalThis.accountTestClient = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
      rpc: async () => ({ data: [], error: null }),
      from(table) {
        assert.equal(table, 'bookings');
        let updating = false;
        return {
          select() { return this; },
          eq(column, value) { assert.equal(column, 'code'); assert.equal(value, booking.code); return this; },
          update() { updating = true; updates++; return this; },
          async maybeSingle() {
            if (updating) return { data: null, error: { code: '23505', message: 'pro_slot_taken' } };
            lookups++;
            if (lookups === 1) {
              return {
                data: scenario === 'update-conflict' ? { ...remote, status: 'pending' }
                  : scenario === 'already-confirmed' ? remote
                    : scenario === 'already-paid' ? { ...remote, status: 'pending_payment', payment_status: 'paid' } : null,
                error: null,
              };
            }
            if (scenario === 'lookup-error') return { data: null, error: { message: 'read denied' } };
            return { data: scenario === 'confirmed' || scenario === 'update-conflict' ? remote
              : scenario === 'paid' ? { ...remote, status: 'pending_payment', payment_status: 'paid' } : null, error: null };
          },
          async insert() {
            inserts++;
            return scenario === 'unique-code'
              ? { error: { code: '23505', message: 'duplicate key' }, status: 409 }
              : scenario === 'http-conflict'
                ? { error: { message: 'conflict' }, status: 409 }
                : { error: { code: '23505', message: 'bookings_pro_slot_unique' }, status: 409 };
          },
        };
      },
    };
    const result = await syncLocalCustomerData();
    const isConfirmed = ['confirmed', 'paid', 'already-confirmed', 'already-paid', 'update-conflict'].includes(scenario);
    const stored = JSON.parse(records.get('life-market-bookings'));
    if (isConfirmed) {
      assert.equal(result.ok, true, scenario);
      assert.equal(stored[0].id, 'remote-id');
      if (scenario === 'paid' || scenario === 'already-paid') assert.equal(stored[0].paymentStatus, 'paid');
      else assert.equal(stored[0].status, 'Confirmed');
      assert.equal(events[0].detail.reconciledBookings[0].code, booking.code);
    } else {
      assert.equal(result.ok, false, scenario);
      if (scenario === 'lookup-error') {
        assert.match(result.error, /read denied/);
      } else {
        assert.deepEqual(stored, []);
        assert.deepEqual(events[0].detail.removedBookingCodes, [booking.code]);
      }
      // Even if stale UI state writes the record back, automatic sync cannot POST it again.
      records.set('life-market-bookings', JSON.stringify([booking]));
      await syncLocalCustomerData();
      assert.equal(inserts, 1, scenario);
      const repeated = await saveBooking(booking, false);
      assert.equal(repeated.ok, false, scenario);
      assert.equal(inserts, 1, scenario);
    }
    if (scenario === 'already-confirmed' || scenario === 'already-paid') {
      assert.equal(inserts, 0);
      assert.equal(updates, 0);
    } else if (scenario === 'update-conflict') assert.equal(updates, 1);
    else assert.equal(inserts, 1, scenario);
  }
});

test('overlapping booking loads clear resolved conflict markers without affecting other accounts', async (t) => {
  const oldWindow = globalThis.window;
  t.after(() => { globalThis.window = oldWindow; });
  const records = new Map([
    ['life-market-booking-sync-conflicts', JSON.stringify(['account-a:LM-confirmed', 'account-a:LM-paid', 'account-a:LM-held', 'account-a:LM-cancelled', 'account-a:LM-refunded', 'account-a:LM-other', 'account-b:LM-cancelled'])],
  ]);
  globalThis.window = {
    localStorage: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
  };
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const calls = [];
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from(table) {
      calls.push(table);
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        then(resolve, reject) {
          const result = table === 'bookings'
            ? gate.then(() => ({ data: [
              { id: 'id-1', code: 'LM-confirmed', status: 'confirmed' },
              { id: 'id-2', code: 'LM-paid', status: 'pending_payment', payment_status: 'paid' },
              { id: 'id-3', code: 'LM-held', status: 'pending_payment', payment_status: 'pending', customer_id: 'account-a' },
              { id: 'id-4', code: 'LM-cancelled', status: 'cancelled', payment_status: 'pending' },
              { id: 'id-5', code: 'LM-refunded', status: 'pending', payment_status: 'refunded' },
            ], error: null }))
            : Promise.resolve({ data: [], error: null });
          return result.then(resolve, reject);
        },
      };
    },
  };
  const first = loadBookings();
  const second = loadBookings();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['bookings']);
  release();
  const results = await Promise.all([first, second]);
  assert.ok(results.every((result) => result.ok && result.data[0].status === 'Confirmed'));
  assert.deepEqual(calls, ['bookings', 'pros', 'messages', 'messages', 'messages', 'messages', 'messages']);
  assert.deepEqual(JSON.parse(records.get('life-market-booking-sync-conflicts')), ['account-a:LM-other', 'account-b:LM-cancelled']);
});

test('stale bookings whose messages are unavailable are skipped without an account sync error', async () => {
  const rows = [
    {
      id: 'id-live',
      code: 'LM-live',
      customer_id: 'account-a',
      provider_id: 'pro-1',
      provider_name: 'Test Pro',
      category: 'cleaning',
      preferred_date: '2026-12-20',
      preferred_time_slot: 'morning',
      status: 'confirmed',
      total_amount: 46.2,
      created_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 'id-stale',
      code: 'LM-stale',
      customer_id: 'account-a',
      provider_id: 'pro-1',
      provider_name: 'Test Pro',
      category: 'cleaning',
      preferred_date: '2026-12-21',
      preferred_time_slot: 'morning',
      status: 'confirmed',
      total_amount: 46.2,
      created_at: '2026-12-02T00:00:00Z',
    },
  ];
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from(table) {
      return {
        select() { return this; },
        eq(column, value) {
          if (table === 'messages') {
            this.order = async () => value === 'id-stale'
              ? { data: null, error: { message: 'Booking is not available to this account.' } }
              : { data: [], error: null };
            return this;
          }
          if (table === 'bookings') {
            this.order = async () => ({ data: rows, error: null });
            return this;
          }
          this.order = async () => ({ data: [], error: null });
          return this;
        },
      };
    },
  };
  const result = await loadBookings();
  assert.equal(result.ok, true);
  assert.equal(result.mode, 'supabase');
  assert.deepEqual(result.data?.map((booking) => booking.code), ['LM-live']);
});

test('sync reports only the last slot conflict while preserving other errors and suppression markers', async (t) => {
  const oldWindow = globalThis.window;
  const oldCustomEvent = globalThis.CustomEvent;
  t.after(() => { globalThis.window = oldWindow; globalThis.CustomEvent = oldCustomEvent; });
  const bookings = Array.from({ length: 10 }, (_, index) => ({
    code: `LM-${index}`, providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', hours: 2, addOns: [], totalAmount: 46.2,
    status: 'Pending Pro Confirmation', messages: [], preChecklist: [], postChecklist: [],
  }));
  bookings.push({ ...bookings[0], code: 'LM-error' });
  const records = new Map([['life-market-bookings', JSON.stringify(bookings)]]);
  globalThis.window = {
    localStorage: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
    dispatchEvent() {},
  };
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: null, error: null }; },
        async insert(fields) {
          return fields.code === 'LM-error'
            ? { error: { message: 'database unavailable' } }
            : { error: { message: 'pro_slot_taken' }, status: 409 };
        },
      };
    },
  };
  const result = await syncLocalCustomerData();
  assert.equal(result.ok, false);
  assert.match(result.error, /Booking LM-error: database unavailable/);
  assert.match(result.error, /Booking LM-9: That Pro was just booked/);
  assert.doesNotMatch(result.error, /Booking LM-[0-8]: That Pro was just booked/);
  assert.deepEqual(JSON.parse(records.get('life-market-booking-sync-conflicts')), bookings.slice(0, 10).map((booking) => `account-a:${booking.code}`));
});

test('unrelated unique errors without a 409 are not reported as slot conflicts', async () => {
  const booking = {
    code: 'LM-unique-error', providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', hours: 2, addOns: [], totalAmount: 46.2,
    status: 'Pending Pro Confirmation', preChecklist: [], postChecklist: [],
  };
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from() {
      return {
        select() { return this; }, eq() { return this; },
        async maybeSingle() { return { data: null, error: null }; },
        async insert() { return { error: { code: '23505', message: 'unrelated unique constraint' } }; },
      };
    },
  };
  const result = await saveBooking(booking, false);
  assert.equal(result.ok, false);
  assert.notEqual(result.conflict, true);
  assert.match(result.error, /unrelated unique constraint/);
});

test('occupied slots are checked before insert and a newly visible matching booking is reconciled', async (t) => {
  const booking = {
    code: 'LM-slot', providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', alternateDate: '', alternateTimeSlot: '',
    hours: 2, addOns: [], totalAmount: 46.2, status: 'Pending Pro Confirmation',
    createdAt: '2026-12-01T00:00:00Z', messages: [], preChecklist: [], postChecklist: [],
  };
  const originalWindow = globalThis.window;
  const originalCustomEvent = globalThis.CustomEvent;
  t.after(() => {
    globalThis.window = originalWindow;
    globalThis.CustomEvent = originalCustomEvent;
  });
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  for (const scenario of ['occupied', 'confirmed', 'pending', 'pending_payment', 'rpc-error']) {
    const records = new Map([['life-market-bookings', JSON.stringify([booking])]]);
    globalThis.window = {
      localStorage: {
        getItem: (key) => records.get(key) ?? null,
        setItem: (key, value) => records.set(key, value),
      },
      dispatchEvent() {},
    };
    let lookups = 0;
    let inserts = 0;
    globalThis.accountTestClient = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
      async rpc(name, args) {
        assert.equal(name, 'get_pro_booked_slots');
        assert.deepEqual(args, { p_pro_id: 'pro-1', p_from: booking.date, p_to: booking.date });
        return scenario === 'rpc-error'
          ? { data: null, error: { message: 'availability unavailable' } }
          : { data: [{ booked_date: booking.date, time_slot: booking.timeSlot }], error: null };
      },
      from(table) {
        assert.equal(table, 'bookings');
        return {
          select() { return this; },
          eq() { return this; },
          async maybeSingle() {
            lookups++;
            return {
              data: lookups === 2 && (scenario === 'confirmed' || scenario === 'pending' || scenario === 'pending_payment')
                ? { id: 'remote-id', code: booking.code, status: scenario, customer_id: 'account-a', provider_id: booking.providerId }
                : null,
              error: null,
            };
          },
          async insert() { inserts++; return { error: null }; },
        };
      },
    };
    const result = await saveBooking(booking, false);
    assert.equal(inserts, 0, scenario);
    if (scenario === 'rpc-error') {
      assert.match(result.error, /availability unavailable/);
    } else if (scenario === 'occupied') {
      assert.equal(result.conflict, true);
      assert.deepEqual(JSON.parse(records.get('life-market-bookings')), []);
    } else {
      assert.equal(result.ok, true, scenario);
      assert.equal(result.data.id, 'remote-id');
      assert.equal(result.data.status, scenario === 'confirmed' ? 'Confirmed' : 'Pending Pro Confirmation');
    }
  }
});

test('concurrent saves check the database in order and do not repeat a conflicting POST', async () => {
  const booking = {
    code: 'LM-concurrent', providerId: 'pro-1', providerName: 'Test Pro',
    category: 'cleaning', date: '2026-12-20', timeSlot: 'morning',
    alternateDate: '', alternateTimeSlot: '', hours: 2, addOns: [],
    totalAmount: 46.2, status: 'Pending Pro Confirmation',
    createdAt: '2026-12-01T00:00:00Z', messages: [], preChecklist: [], postChecklist: [],
  };
  for (const conflict of [false, true]) {
    const calls = [];
    let remote = null;
    let releaseInsert;
    let insertStarted;
    const started = new Promise((resolve) => { insertStarted = resolve; });
    const release = new Promise((resolve) => { releaseInsert = resolve; });
    globalThis.accountTestClient = {
      auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
      rpc: async () => { calls.push('SLOT'); return { data: [], error: null }; },
      from(table) {
        assert.equal(table, 'bookings');
        let updating = false;
        return {
          select() { return this; },
          eq() { return this; },
          update() { updating = true; return this; },
          async maybeSingle() {
            calls.push(updating ? 'PATCH' : 'GET');
            return { data: updating ? { id: 'remote-id' } : remote, error: null };
          },
          async insert() {
            calls.push('POST');
            insertStarted();
            await release;
            if (conflict) return { error: { code: '23505', message: 'bookings_pro_slot_unique' }, status: 409 };
            remote = { id: 'remote-id', code: booking.code, status: 'pending' };
            return { error: null };
          },
        };
      },
    };

    const first = saveBooking(booking, false);
    await started;
    const second = saveBooking({ ...booking, customerName: 'Updated' }, false);
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(calls, ['GET', 'SLOT', 'POST']);
    releaseInsert();
    const results = await Promise.all([first, second]);
    if (conflict) {
      assert.deepEqual(calls, ['GET', 'SLOT', 'POST', 'GET']);
      assert.ok(results.every((result) => result.conflict));
    } else {
      assert.deepEqual(calls, ['GET', 'SLOT', 'POST', 'GET', 'PATCH']);
      assert.ok(results.every((result) => result.ok));
    }
  }
});

test('different booking codes for the same slot are checked serially before POST', async () => {
  const booking = {
    code: 'LM-slot-a', providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', alternateDate: '', alternateTimeSlot: '',
    hours: 2, addOns: [], totalAmount: 46.2, status: 'Pending Pro Confirmation',
    createdAt: '2026-12-01T00:00:00Z', messages: [], preChecklist: [], postChecklist: [],
  };
  let releaseInsert;
  let notifyStarted;
  let taken = false;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const release = new Promise((resolve) => { releaseInsert = resolve; });
  const calls = [];
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    async rpc() {
      calls.push('SLOT');
      return { data: taken ? [{ booked_date: booking.date, time_slot: booking.timeSlot }] : [], error: null };
    },
    from(table) {
      assert.equal(table, 'bookings');
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { calls.push('GET'); return { data: null, error: null }; },
        async insert() {
          calls.push('POST');
          notifyStarted();
          await release;
          taken = true;
          return { error: null };
        },
      };
    },
  };
  const first = saveBooking(booking, false);
  await started;
  const second = saveBooking({ ...booking, code: 'LM-slot-b' }, false);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(calls, ['GET', 'SLOT', 'POST', 'GET']);
  releaseInsert();
  assert.equal((await first).ok, true);
  assert.equal((await second).conflict, true);
  assert.deepEqual(calls, ['GET', 'SLOT', 'POST', 'GET', 'SLOT', 'GET']);
});

test('overlapping customer syncs share one booking operation', async (t) => {
  const booking = {
    code: 'LM-sync-once', providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', alternateDate: '', alternateTimeSlot: '',
    hours: 2, addOns: [], totalAmount: 46.2, status: 'Pending Pro Confirmation',
    createdAt: '2026-12-01T00:00:00Z', messages: [], preChecklist: [], postChecklist: [],
  };
  const originalWindow = globalThis.window;
  const originalCustomEvent = globalThis.CustomEvent;
  t.after(() => {
    globalThis.window = originalWindow;
    globalThis.CustomEvent = originalCustomEvent;
  });
  const records = new Map([['life-market-bookings', JSON.stringify([booking])]]);
  let events = 0;
  globalThis.window = {
    localStorage: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
    dispatchEvent() { events++; },
  };
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  let releaseInsert;
  let notifyStarted;
  const started = new Promise((resolve) => { notifyStarted = resolve; });
  const release = new Promise((resolve) => { releaseInsert = resolve; });
  const calls = [];
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    rpc: async () => { calls.push('SLOT'); return { data: [], error: null }; },
    from(table) {
      assert.equal(table, 'bookings');
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() { calls.push('GET'); return { data: null, error: null }; },
        async insert() { calls.push('POST'); notifyStarted(); await release; return { error: null }; },
      };
    },
  };
  const first = syncLocalCustomerData();
  await started;
  const second = syncLocalCustomerData();
  await new Promise((resolve) => setTimeout(resolve, 0));
  releaseInsert();
  assert.ok((await first).ok);
  assert.ok((await second).ok);
  assert.deepEqual(calls, ['GET', 'SLOT', 'POST']);
  assert.equal(events, 1);
});

test('PostgREST 409 is not retried by the client or a later sync', async (t) => {
  const booking = {
    code: 'LM-postgrest', providerId: 'pro-1', providerName: 'Test Pro',
    category: 'cleaning', date: '2026-12-20', timeSlot: 'morning',
    alternateDate: '', alternateTimeSlot: '', hours: 2, addOns: [],
    totalAmount: 46.2, status: 'Pending Pro Confirmation',
    createdAt: '2026-12-01T00:00:00Z', messages: [], preChecklist: [], postChecklist: [],
  };
  const originalWindow = globalThis.window;
  const originalCustomEvent = globalThis.CustomEvent;
  t.after(() => {
    globalThis.window = originalWindow;
    globalThis.CustomEvent = originalCustomEvent;
  });
  const records = new Map([['life-market-bookings', JSON.stringify([booking])]]);
  globalThis.window = {
    localStorage: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
    dispatchEvent() {},
  };
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  const methods = [];
  const client = createClient('https://example.test', 'test-key', {
    auth: { persistSession: false },
    global: {
      fetch: async (url, options) => {
        if (String(url).includes('/rpc/')) {
          methods.push('SLOT');
          return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
        }
        methods.push(options.method);
        return options.method === 'POST'
          ? new Response(JSON.stringify({ code: '23505', message: 'bookings_pro_slot_unique' }), {
            status: 409, headers: { 'Content-Type': 'application/json' },
          })
          : new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      },
    },
  });
  client.auth.getSession = async () => ({
    data: { session: { user: { id: 'account-a' }, access_token: 'test-token' } }, error: null,
  });
  globalThis.accountTestClient = client;

  assert.equal((await syncLocalCustomerData()).ok, false);
  records.set('life-market-bookings', JSON.stringify([booking]));
  assert.equal((await syncLocalCustomerData()).ok, true);
  assert.deepEqual(methods, ['GET', 'SLOT', 'POST', 'GET', 'GET']);
});

test('suppressed bookings are rechecked without POST and restored when resolved or owned pending payment', async (t) => {
  const booking = {
    code: 'LM-confirmed-after-conflict', providerId: 'pro-1', providerName: 'Test Pro',
    category: 'cleaning', date: '2026-12-20', timeSlot: 'morning',
    hours: 2, addOns: [], totalAmount: 46.2, status: 'Pending Pro Confirmation',
    createdAt: '2026-12-01T00:00:00Z', messages: [], preChecklist: [], postChecklist: [],
  };
  const oldWindow = globalThis.window;
  const oldCustomEvent = globalThis.CustomEvent;
  t.after(() => { globalThis.window = oldWindow; globalThis.CustomEvent = oldCustomEvent; });
  const records = new Map([
    ['life-market-bookings', JSON.stringify([booking])],
    ['life-market-booking-sync-conflicts', JSON.stringify([`account-a:${booking.code}`, 'account-b:LM-other'])],
  ]);
  const events = [];
  globalThis.window = {
    localStorage: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
    dispatchEvent: (event) => events.push(event),
  };
  globalThis.CustomEvent = class { constructor(type, options) { this.type = type; this.detail = options?.detail; } };
  let posts = 0;
  let remoteStatus = 'confirmed';
  let remotePaymentStatus = 'pending';
  let remoteHoldExpiresAt;
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    from(table) {
      assert.equal(table, 'bookings');
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() {
          return { data: { id: 'remote-id', code: booking.code, customer_id: 'account-a', provider_id: booking.providerId, status: remoteStatus, payment_status: remotePaymentStatus, hold_expires_at: remoteHoldExpiresAt }, error: null };
        },
        async insert() { posts++; return { error: null }; },
      };
    },
  };
  const result = await syncLocalCustomerData();
  assert.equal(result.ok, true);
  assert.equal(result.error, undefined);
  assert.equal(posts, 0);
  assert.equal(JSON.parse(records.get('life-market-bookings'))[0].status, 'Confirmed');
  assert.deepEqual(JSON.parse(records.get('life-market-booking-sync-conflicts')), ['account-b:LM-other']);
  assert.equal(events[0].detail.reconciledBookings[0].code, booking.code);
  records.set('life-market-bookings', JSON.stringify([booking]));
  records.set('life-market-booking-sync-conflicts', JSON.stringify([`account-a:${booking.code}`, 'account-b:LM-other']));
  remoteStatus = 'pending_payment';
  remotePaymentStatus = 'paid';
  const paidResult = await syncLocalCustomerData();
  assert.equal(paidResult.ok, true);
  assert.equal(posts, 0);
  assert.equal(JSON.parse(records.get('life-market-bookings'))[0].paymentStatus, 'paid');
  assert.deepEqual(JSON.parse(records.get('life-market-booking-sync-conflicts')), ['account-b:LM-other']);
  assert.equal(events[1].detail.reconciledBookings[0].code, booking.code);
  records.set('life-market-bookings', JSON.stringify([booking]));
  records.set('life-market-booking-sync-conflicts', JSON.stringify([`account-a:${booking.code}`, 'account-b:LM-other']));
  remotePaymentStatus = 'pending';
  const pendingResult = await syncLocalCustomerData();
  assert.equal(pendingResult.ok, true);
  assert.equal(posts, 0);
  assert.equal(JSON.parse(records.get('life-market-bookings'))[0].pendingPayment, true);
  assert.deepEqual(JSON.parse(records.get('life-market-booking-sync-conflicts')), ['account-b:LM-other']);
  assert.equal(events[2].detail.reconciledBookings[0].code, booking.code);
  records.set('life-market-bookings', JSON.stringify([booking]));
  records.set('life-market-booking-sync-conflicts', JSON.stringify([`account-a:${booking.code}`, 'account-b:LM-other']));
  remoteStatus = 'pending';
  remoteHoldExpiresAt = new Date(Date.now() + 60000).toISOString();
  assert.equal((await syncLocalCustomerData()).ok, true);
  assert.equal(posts, 0);
  assert.equal(JSON.parse(records.get('life-market-bookings'))[0].holdExpiresAt, remoteHoldExpiresAt);
  assert.deepEqual(JSON.parse(records.get('life-market-booking-sync-conflicts')), ['account-b:LM-other']);
  assert.equal(events[3].detail.reconciledBookings[0].code, booking.code);
  for (const [status, paymentStatus] of [['cancelled', 'pending'], ['pending', 'refunded']]) {
    records.set('life-market-bookings', JSON.stringify([booking]));
    records.set('life-market-booking-sync-conflicts', JSON.stringify([`account-a:${booking.code}`, 'account-b:LM-other']));
    remoteStatus = status;
    remotePaymentStatus = paymentStatus;
    remoteHoldExpiresAt = undefined;
    assert.equal((await syncLocalCustomerData()).ok, true);
    assert.equal(posts, 0);
    assert.deepEqual(JSON.parse(records.get('life-market-booking-sync-conflicts')), ['account-b:LM-other']);
    const stored = JSON.parse(records.get('life-market-bookings'))[0];
    if (status === 'cancelled') assert.equal(stored.status, 'Cancelled');
    else assert.equal(stored.paymentStatus, 'refunded');
  }
});

test('a confirmed booking returns a clean success without insert or update', async () => {
  const booking = {
    code: 'LM-clean', providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', hours: 2, addOns: [], totalAmount: 46.2,
    status: 'Pending Pro Confirmation', messages: [], preChecklist: [], postChecklist: [],
  };
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        async maybeSingle() {
          return { data: { id: 'remote-id', code: booking.code, provider_id: booking.providerId, status: 'confirmed' }, error: null };
        },
      };
    },
  };
  const result = await saveBooking(booking, false);
  assert.equal(result.ok, true);
  assert.equal(result.conflict, false);
  assert.equal(result.error, undefined);
  assert.equal(result.data.status, 'Confirmed');
});

test('an already webhook-confirmed booking synced as Confirmed is treated as synced, not updated into a conflict', async () => {
  const booking = {
    code: 'LM-webhook-synced', providerId: 'pro-1', providerName: 'Test Pro', category: 'cleaning',
    date: '2026-12-20', timeSlot: 'morning', hours: 2, addOns: [], totalAmount: 46.2,
    status: 'Confirmed', paymentStatus: 'paid', messages: [], preChecklist: [], postChecklist: [],
  };
  let updateCalled = false;
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    from() {
      return {
        select() { return this; },
        eq() { return this; },
        update() { updateCalled = true; return this; },
        async maybeSingle() {
          return { data: { id: 'remote-id', code: booking.code, provider_id: booking.providerId, status: 'confirmed', payment_status: 'paid' }, error: null };
        },
      };
    },
  };
  const result = await saveBooking(booking, false);
  assert.equal(updateCalled, false, 'must not attempt an update on an already-synced booking');
  assert.equal(result.ok, true);
  assert.equal(result.conflict, false);
  assert.equal(result.error, undefined);
  assert.equal(result.data.status, 'Confirmed');
});

test('concurrent account components share profile and pro requests', async () => {
  const calls = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const client = {
    from(table) {
      calls.push(table);
      return {
        select() { return this; },
        eq() { return this; },
        order() { return this; },
        async limit() { return { data: [{ id: 'pro-1' }], error: null }; },
        async maybeSingle() {
          await gate;
          return {
            data: {
              id: 'account-a',
              email: 'test@example.test',
              full_name: '',
              role: 'customer',
              default_zip: null,
              phone: null,
            },
            error: null,
          };
        },
      };
    },
  };
  const session = { user: { id: 'account-a', email: 'test@example.test' } };
  const first = loadAccountProfile(client, session);
  const second = loadAccountProfile(client, session);
  assert.deepEqual(calls, ['profiles']);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.equal(a.ok, true);
  assert.deepEqual(a, b);
  assert.deepEqual(calls, ['profiles', 'pros']);
});

test('account collections are scoped to the current session and never import unowned device data', async () => {
  const calls = [];
  const records = new Map([
    ['life-market-saved-addresses', JSON.stringify([{ id: 'legacy-address' }])],
    ['life-market-notifications', JSON.stringify([{ id: 'legacy-notification' }])],
  ]);
  globalThis.window = {
    localStorage: {
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, value),
    },
  };
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    from(table) {
      calls.push(['from', table]);
      const query = {
        select() { return this; },
        eq(column, value) { calls.push(['eq', table, column, value]); return this; },
        order() { return this; },
        limit() { return this; },
        then(resolve, reject) { return Promise.resolve({ data: [], error: null }).then(resolve, reject); },
      };
      return query;
    },
  };

  assert.equal((await syncLocalCustomerData()).ok, true);
  assert.deepEqual(calls, []);
  assert.equal((await loadSavedAddresses('account-a')).ok, true);
  assert.equal((await loadNotifications('account-a')).ok, true);
  assert.ok(calls.some((call) => call.join(':') === 'eq:saved_addresses:user_id:account-a'));
  assert.ok(calls.some((call) => call.join(':') === 'eq:notifications:user_id:account-a'));

  calls.length = 0;
  assert.equal((await loadNotifications('account-b')).ok, false);
  assert.equal((await saveNotification({ id: 'n', type: 'test', title: 'test', body: '', metadata: {}, createdAt: '' }, 'account-b')).ok, false);
  assert.deepEqual(calls, []);
  assert.equal(JSON.parse(records.get('life-market-saved-addresses'))[0].id, 'legacy-address');
  assert.equal(JSON.parse(records.get('life-market-notifications'))[0].id, 'legacy-notification');
});

test('individual reads and clearing read notifications are scoped to the signed-in user', async () => {
  const calls = [];
  let failure = null;
  globalThis.accountTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    from(table) {
      calls.push(['from', table]);
      return {
        update(value) { calls.push(['update', value]); return this; },
        delete() { calls.push(['delete']); return this; },
        eq(...args) { calls.push(['eq', ...args]); return this; },
        is(...args) { calls.push(['is', ...args]); return this; },
        in(...args) { calls.push(['in', ...args]); return this; },
        not(...args) { calls.push(['not', ...args]); return this; },
        then(resolve, reject) { return Promise.resolve({ error: failure }).then(resolve, reject); },
      };
    },
  };

  assert.equal((await markRemoteNotificationRead('n1', 'account-a', '2026-01-01T00:00:00Z')).ok, true);
  assert.deepEqual(calls, [
    ['from', 'notifications'], ['update', { read_at: '2026-01-01T00:00:00Z' }],
    ['eq', 'user_id', 'account-a'], ['eq', 'id', 'n1'], ['is', 'read_at', null],
  ]);
  calls.length = 0;
  assert.equal((await deleteRemoteReadNotifications(['n1', 'n2'], 'account-a')).ok, true);
  assert.deepEqual(calls, [
    ['from', 'notifications'], ['delete'], ['eq', 'user_id', 'account-a'],
    ['in', 'id', ['n1', 'n2']], ['not', 'read_at', 'is', null],
  ]);
  calls.length = 0;
  assert.equal((await deleteRemoteReadNotifications([], 'account-a')).ok, true);
  assert.equal((await markRemoteNotificationRead('n1', 'account-b', 'now')).ok, false);
  assert.deepEqual(calls, []);
  failure = { message: 'denied' };
  assert.equal((await deleteRemoteReadNotifications(['n1'], 'account-a')).error, 'denied');
});
