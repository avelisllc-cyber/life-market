import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import {
  CHECKLIST_REJECTED_EVENT, checklistSequence, flushPendingChecklists, queueOldChecklistMarks,
  recordChecklistMark, withPendingChecklists,
} from '../lib/lifemarket/checklist-sync.ts';
import { clearAccountData } from '../lib/device-data.ts';

const mocks = {
  '@/lib/supabaseClient': 'export const isSupabaseConfigured = true; export const getSupabaseClient = () => globalThis.checklistClient;',
  '@/lib/lifeMarket': 'export const maskContactDetails = value => ({ value, wasFiltered: false });',
  '@/lib/lifemarket/availability': 'export const ALL_WEEKDAYS = [];',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/lifemarket/photo-storage') {
      return { url: new URL('../lib/lifemarket/photo-storage.ts', import.meta.url).href, shortCircuit: true };
    }
    if (['booking-display', 'pro-bookings', 'checklist-sync'].some((name) => specifier === `@/lib/lifemarket/${name}`)) {
      return { url: new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, shortCircuit: true };
    }
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { loadBookings, saveBooking, syncLocalCustomerData } = await import('../lib/dataService.ts');

const ID = '11111111-1111-4111-8111-111111111111';
const list = (...done) => done.map((completed, index) => ({ id: `pre-${index}`, label: `item ${index}`, completed }));
const device = (changes) => ({
  id: ID, code: 'LM-1', providerId: 'pro-1', customerId: 'user', providerName: 'P', totalAmount: 100,
  date: '2027-01-10', timeSlot: 'morning', status: 'Confirmed', preChecklist: list(false, false), postChecklist: [],
  ...changes,
});
const ticks = (items) => items.map((item) => item.completed);

// Every test uses its own account, so nothing carries over between them.
let account = 0;
function setup({ state = { preChecklist: list(false, false) }, bookings, row } = {}) {
  const userId = `user-${++account}`;
  const records = new Map();
  if (bookings) records.set('life-market-bookings', JSON.stringify(bookings));
  const events = [];
  globalThis.window = {
    localStorage: {
      get length() { return records.size; },
      key: (index) => [...records.keys()][index] ?? null,
      getItem: (key) => records.get(key) ?? null,
      setItem: (key, value) => records.set(key, String(value)),
      removeItem: (key) => records.delete(key),
    },
    dispatchEvent: (event) => events.push(event),
  };
  const db = {
    row: { id: ID, code: 'LM-1', customer_id: userId, provider_id: 'pro-1', status: 'confirmed', payment_status: 'paid', checklist_state: state, ...row },
    writes: [], reads: 0,
    readError: null, writeError: null, keepOldValue: false, missing: false, onWrite: null, beforeList: null,
  };
  const client = {
    auth: { getSession: async () => ({ data: { session: { user: { id: userId } } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    storage: { from: () => ({}) },
    from(table) {
      let patch = null;
      let single = false;
      const run = async () => {
        if (table === 'messages') return { data: [], error: null, count: 0 };
        if (table !== 'bookings') return { data: [], error: null };
        if (patch) {
          db.writes.push(patch);
          await db.onWrite?.();
          if (db.writeError) return { data: null, error: db.writeError };
          if (!db.keepOldValue) Object.assign(db.row, structuredClone(patch));
          return { data: structuredClone(db.row), error: null };
        }
        db.reads += 1;
        if (db.readError) return { data: null, error: db.readError };
        const found = db.missing ? null : structuredClone(db.row);
        if (single) return { data: found, error: null };
        await db.beforeList?.();
        return { data: found ? [found] : [], error: null };
      };
      const query = {
        select: () => query, eq: () => query, in: () => query, order: () => query, range: () => query,
        update: (value) => { patch = value; return query; },
        maybeSingle: () => { single = true; return run(); },
        then: (resolve, reject) => run().then(resolve, reject),
      };
      return query;
    },
  };
  globalThis.checklistClient = client;
  const tick = (itemId, completed = true, booking = device()) =>
    recordChecklistMark(userId, booking, 'preChecklist', itemId, completed);
  const shown = (booking = device()) => ticks(withPendingChecklists(userId, [booking])[0].preChecklist);
  const send = () => flushPendingChecklists(client, userId);
  return { userId, db, client, events, records, tick, shown, send };
}

test('a tick is written alone and keeps the other person\'s ticks and the proof', async () => {
  const proof = { before: { dataUrl: 'stored', caption: 'before', updatedAt: '' } };
  const { db, tick, send, shown } = setup({ state: { preChecklist: list(false, true), serviceProof: proof } });
  tick('pre-0');
  assert.equal(await send(), null);
  assert.deepEqual(Object.keys(db.writes[0]), ['checklist_state']);
  assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [true, true]);
  assert.deepEqual(db.row.checklist_state.serviceProof, proof);
  // Nothing is waiting any more, so the database's value is what shows.
  assert.deepEqual(shown(device({ preChecklist: list(false, true) })), [false, true]);
});

test('an unticked item is sent too', async () => {
  const { db, tick, send } = setup({ state: { preChecklist: list(true, true) } });
  tick('pre-0', false);
  await send();
  assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [false, true]);
});

for (const [name, break_] of [
  ['the database returns an error', (db) => { db.writeError = { message: 'permission denied' }; }],
  ['a database rule silently keeps the old value', (db) => { db.keepOldValue = true; }],
  ['the booking cannot be read', (db) => { db.readError = { message: 'offline' }; }],
  ['the booking is not visible', (db) => { db.missing = true; }],
]) {
  test(`a tick stays waiting and is reported when ${name}`, async (t) => {
    t.mock.method(console, 'error', () => {});
    const { db, tick, send, shown, events } = setup();
    tick('pre-0');
    break_(db);
    assert.deepEqual((await send()).codes, ['LM-1']);
    await send();
    assert.deepEqual(events.map((event) => [event.type, event.detail.codes]), [[CHECKLIST_REJECTED_EVENT, ['LM-1']]]);
    assert.deepEqual(shown(), [true, false]);

    // The next attempt, here after the database allows it, sends it.
    Object.assign(db, { writeError: null, keepOldValue: false, readError: null, missing: false });
    assert.equal(await send(), null);
    assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [true, false]);
  });
}

test('a tick changed while it was being sent is sent again', async () => {
  const { db, tick, send, shown } = setup();
  tick('pre-0');
  db.onWrite = () => { db.onWrite = null; tick('pre-0', false); };
  await send();
  assert.deepEqual(shown(device({ preChecklist: list(true, false) })), [false, false]);
  await send();
  assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [false, false]);
});

test('the device list is used when the database has no list yet', async () => {
  const { db, tick, send, shown } = setup({ state: {} });
  tick('pre-1');
  assert.deepEqual(shown(device({ preChecklist: [] })), [false, true]);
  await send();
  assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [false, true]);
});

test('demo and device-only bookings are not queued', async () => {
  const { tick, send, db } = setup();
  tick('pre-0', true, device({ providerId: 'sample-cleaning-1' }));
  tick('pre-0', true, device({ id: 'booking-local' }));
  await send();
  assert.equal(db.reads, 0);
});

test('older ticks are queued once and never remove a tick the database has', async () => {
  const old = [
    device({ preChecklist: list(true, false) }),
    device({ id: 'booking-local', code: 'LM-local', preChecklist: list(true, true) }),
    device({ id: ID, code: 'LM-demo', providerId: 'sample-cleaning-1', preChecklist: list(true, true) }),
  ];
  const { userId, db, send, records } = setup({ bookings: old, state: { preChecklist: list(false, true) } });
  queueOldChecklistMarks(userId);
  await send();
  assert.equal(db.writes.length, 1);
  assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [true, true]);

  // Later changes in the database are not overwritten by the same old ticks.
  db.row.checklist_state = { preChecklist: list(false, false) };
  records.set('life-market-bookings', JSON.stringify(old));
  queueOldChecklistMarks(userId);
  await send();
  assert.equal(db.writes.length, 1);
});

test('older ticks left by another account are not sent', async () => {
  const { userId, db, send, records } = setup({ bookings: [device({ preChecklist: list(true, true) })] });
  records.set('life-market-data-owner', 'someone-else');
  queueOldChecklistMarks(userId);
  await send();
  assert.equal(db.reads, 0);
});

test('waiting ticks survive signing out and belong to their account only', async () => {
  const { tick, shown, records } = setup();
  tick('pre-0');
  clearAccountData(window.localStorage);
  assert.deepEqual([...records.keys()], ['life-market-checklist-sync']);
  assert.deepEqual(shown(), [true, false]);
  assert.deepEqual(ticks(withPendingChecklists('another', [device()])[0].preChecklist), [false, false]);
});

test('a list requested before a tick was accepted still shows it', async () => {
  const { userId, tick, send } = setup();
  const since = checklistSequence();
  tick('pre-0');
  await send();
  const stale = [device()];
  assert.deepEqual(ticks(withPendingChecklists(userId, stale, since)[0].preChecklist), [true, false]);
  assert.deepEqual(ticks(withPendingChecklists(userId, stale, checklistSequence())[0].preChecklist), [false, false]);
});

// The startup sync replaces saved bookings with the database's copy. The older
// ticks have to be queued before that happens.
test('the startup sync sends older ticks instead of losing them', async () => {
  const booking = device({ preChecklist: list(true, false) });
  const { userId, db, send } = setup({ bookings: [booking] });
  window.localStorage.setItem('life-market-bookings', JSON.stringify([{ ...booking, customerId: userId }]));
  await syncLocalCustomerData();
  await send();
  assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [true, false]);
});

test('loading bookings retries waiting ticks and shows them', async () => {
  const { tick, db, send, userId } = setup();
  tick('pre-0');
  const result = await loadBookings();
  assert.deepEqual(ticks(result.data[0].preChecklist), [true, false]);
  await send();
  assert.deepEqual(ticks(db.row.checklist_state.preChecklist), [true, false]);
  assert.equal(db.writes.length, 1, userId);
});

test('saving an existing booking never writes the device checklist', async () => {
  const { db, userId } = setup({ row: { status: 'pending', payment_status: 'pending', checklist_state: {} } });
  const result = await saveBooking(
    device({ customerId: userId, status: 'Pending Pro Confirmation', preChecklist: list(true, true) }), false);
  assert.equal(result.ok, true, result.error);
  assert.equal(db.writes.length, 1);
  assert.equal('checklist_state' in db.writes[0], false);
});

test('a list requested before a booking was saved is not reused', async () => {
  const { db, userId } = setup({ row: { status: 'pending', payment_status: 'pending' } });
  let release;
  let held = 0;
  db.beforeList = () => (held++ === 0 ? new Promise((resolve) => { release = resolve; }) : undefined);
  const older = loadBookings();
  await new Promise((resolve) => setImmediate(resolve));
  await saveBooking(device({ customerId: userId, status: 'Pending Pro Confirmation' }), false);
  const newer = loadBookings();
  release();
  await Promise.all([older, newer]);
  assert.equal(held, 2);
});
