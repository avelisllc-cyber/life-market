import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  '@/lib/supabaseClient': 'export const isSupabaseConfigured = true; export const getSupabaseClient = () => globalThis.messageTestClient;',
  '@/lib/lifeMarket': 'export const maskContactDetails = value => ({ value, wasFiltered: false });',
  '@/lib/lifemarket/availability': 'export const ALL_WEEKDAYS = [];',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/lifemarket/photo-storage') {
      return { url: new URL('../lib/lifemarket/photo-storage.ts', import.meta.url).href, shortCircuit: true };
    }
    if (specifier === '@/lib/lifemarket/booking-display' || specifier === '@/lib/lifemarket/pro-bookings' ||
        specifier === '@/lib/lifemarket/checklist-sync') {
      return { url: new URL(`../${specifier.slice(2)}.ts`, import.meta.url).href, shortCircuit: true };
    }
    if (specifier in mocks) {
      return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { loadBookings, countActiveBookings } = await import('../lib/dataService.ts');

const booking = (index, changes) => ({
  id: `id-${index}`, code: `LM-${index}`, customer_id: 'account-a', status: 'confirmed', ...changes,
});
const message = (bookingIndex, index) => ({
  id: `message-${bookingIndex}-${index}`, booking_id: `id-${bookingIndex}`, body: `text ${index}`,
  sender_role: index % 2 ? 'pro' : 'customer', created_at: '2026-12-01T00:00:00Z',
});

// `serverPage` is the most rows the database returns for one request.
function database({ bookings, messages = [], serverPage = 1000, messageError = null, bookingError = null }) {
  const requests = [];
  globalThis.messageTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from(table) {
      const request = { table, columns: '', ids: null, range: null, filters: [] };
      const run = () => {
        requests.push(request);
        if (table === 'bookings') return { data: bookingError ? null : bookings, error: bookingError };
        if (table !== 'messages') return { data: [], error: null };
        if (messageError) return { data: null, error: messageError, count: null };
        const found = messages.filter((row) => request.ids.includes(row.booking_id));
        const [first, last] = request.range;
        return { data: found.slice(first, Math.min(last + 1, first + serverPage)), error: null, count: found.length };
      };
      const query = {
        select: (columns) => { request.columns = columns; return query; },
        eq: (column, value) => { request.filters.push([column, value]); return query; },
        in: (column, values) => { request.ids = values; return query; },
        order: () => query,
        range: (first, last) => { request.range = [first, last]; return query; },
        then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
      };
      return query;
    },
  };
  return requests;
}
const ofTable = (requests, table) => requests.filter((request) => request.table === table);

test('messages of all bookings are read together and each lands on its own booking', async () => {
  const requests = database({
    bookings: [booking(1), booking(2), booking(3)],
    messages: [message(1, 0), message(2, 0), message(1, 1), message(9, 0)],
  });
  const { data } = await loadBookings();
  assert.equal(ofTable(requests, 'messages').length, 1);
  assert.deepEqual(ofTable(requests, 'messages')[0].ids, ['id-1', 'id-2', 'id-3']);
  // No sender or account filter: the database rules decide what comes back.
  assert.deepEqual(ofTable(requests, 'messages')[0].filters, []);
  assert.deepEqual(data.map((item) => item.messages.map((entry) => entry.id)),
    [['message-1-0', 'message-1-1'], ['message-2-0'], []]);
  assert.deepEqual(data[0].messages.map((entry) => entry.sender), ['customer', 'pro']);
});

test('many bookings and long threads are read completely', async () => {
  const bookings = Array.from({ length: 150 }, (_, index) => booking(index));
  const messages = [
    ...Array.from({ length: 70 }, (_, index) => message(0, index)),
    message(149, 0),
  ];
  // A server page smaller than the one asked for must not lose messages.
  const requests = database({ bookings, messages, serverPage: 30 });
  const { data } = await loadBookings();
  assert.deepEqual(ofTable(requests, 'messages').map((request) => [request.ids.length, request.range[0]]),
    [[100, 0], [100, 30], [100, 60], [50, 0]]);
  assert.equal(data[0].messages.length, 70);
  assert.equal(new Set(data[0].messages.map((entry) => entry.id)).size, 70);
  assert.equal(data[149].messages.length, 1);
});

test('bookings still show when messages cannot be loaded', async () => {
  for (const error of [{ message: 'permission denied' }, { message: 'Booking is not available to this account.' }]) {
    database({ bookings: [booking(1), booking(2)], messageError: error });
    const result = await loadBookings();
    assert.equal(result.ok, true);
    assert.equal(result.mode, 'supabase');
    assert.deepEqual(result.data.map((item) => [item.code, item.messages.length]), [['LM-1', 0], ['LM-2', 0]]);
  }
});

test('the badge count asks for the own ids and statuses only', async () => {
  const requests = database({ bookings: [
    booking(1), booking(2, { status: 'pending_payment' }), booking(3, { status: 'completed' }),
    booking(4, { status: 'cancelled' }), booking(5, { id: 'booking-demo-LM-2026-7311' }),
  ] });
  assert.equal(await countActiveBookings(), 2);
  assert.deepEqual(requests.map((request) => [request.table, request.columns, request.filters]),
    [['bookings', 'id, status', [['customer_id', 'account-a']]]]);
});

test('the badge count uses this account\'s saved bookings when the database cannot answer', async (t) => {
  const oldWindow = globalThis.window;
  t.after(() => { globalThis.window = oldWindow; });
  globalThis.window = { localStorage: { getItem: () => JSON.stringify([
    { id: 'a', customerId: 'account-a', status: 'Confirmed' },
    { id: 'b', customerId: 'account-a', status: 'Completed' },
    { id: 'c', customerId: 'account-b', status: 'Confirmed' },
  ]) } };
  database({ bookings: [], bookingError: { message: 'unavailable' } });
  assert.equal(await countActiveBookings(), 1);
});

const { sendMessage } = await import('../lib/dataService.ts');

test('a sent photo goes to private storage and the message keeps only its path', async () => {
  const uploads = [];
  const inserted = [];
  let uploadError = null;
  globalThis.messageTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: 'account-a' } } }, error: null }) },
    storage: { from: (bucket) => ({ upload: async (path) => { uploads.push([bucket, path]); return { error: uploadError }; } }) },
    from: (table) => {
      const query = {
        select: () => query,
        eq: () => query,
        maybeSingle: async () => ({ data: { id: 'id-1' }, error: null }),
        insert: async (row) => { inserted.push([table, row]); return { error: null }; },
      };
      return query;
    },
  };
  const photo = { id: 'a', fileName: 'a.jpg', mimeType: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,aGVsbG8=' };
  const messageId = '12345678-1234-4123-8123-123456789012';

  assert.equal((await sendMessage('LM-1', 'customer', 'hi', false, [photo], messageId)).ok, true);
  assert.deepEqual(uploads, [['booking-chat-photos', `bookings/id-1/${messageId}/0.jpg`]]);
  assert.deepEqual(inserted[0][1].attachments,
    [{ id: 'a', fileName: 'a.jpg', mimeType: 'image/jpeg', path: `bookings/id-1/${messageId}/0.jpg` }]);

  // A failed upload sends nothing, so no message points at a missing photo.
  uploadError = { message: 'offline' };
  assert.deepEqual(await sendMessage('LM-1', 'customer', 'hi', false, [photo], messageId),
    { ok: false, error: 'offline', mode: 'local' });
  assert.equal(inserted.length, 1);
});
