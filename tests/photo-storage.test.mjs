import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeDataUrl, normalizeAttachments, readPhotoForUpload } from '../lib/lifemarket/photo-storage.ts';
import { movePhotos } from '../scripts/move-photos-to-storage.mjs';

const bytes = Buffer.from('a small photo');
const dataUrl = (type = 'image/jpeg', body = bytes) => `data:${type};base64,${body.toString('base64')}`;

test('a picked photo is decoded, and wrong types and sizes are refused', () => {
  assert.deepEqual(Buffer.from(decodeDataUrl(dataUrl()).bytes), bytes);
  assert.equal(decodeDataUrl('https://example.test/a.jpg'), null);
  assert.equal(readPhotoForUpload(dataUrl('image/png')).extension, 'png');
  assert.equal(readPhotoForUpload(dataUrl('image/svg+xml')).ok, false);
  assert.equal(readPhotoForUpload(dataUrl('image/jpeg', Buffer.alloc(5 * 1024 * 1024))).ok, true);
  assert.equal(readPhotoForUpload(dataUrl('image/jpeg', Buffer.alloc(5 * 1024 * 1024 + 1))).ok, false);
});

test('a stored attachment gets an empty dataUrl, an old one keeps its data', () => {
  assert.deepEqual(normalizeAttachments([{ id: '1', path: 'p' }, { id: '2', dataUrl: 'data:x' }, null]),
    [{ id: '1', path: 'p', dataUrl: '' }, { id: '2', dataUrl: 'data:x' }]);
  assert.deepEqual(normalizeAttachments(null), []);
});

/** Tables and storage in memory. `corrupt` makes every stored file come back different. */
function fake(tables, { corrupt = false, uploadError = null } = {}) {
  const files = new Map();
  const writes = [];
  const client = {
    storage: {
      from: (bucket) => ({
        upload: async (path, blob) => {
          if (uploadError) return { error: { message: uploadError } };
          const key = `${bucket}/${path}`;
          if (files.has(key)) return { error: { message: 'The resource already exists', statusCode: '409' } };
          files.set(key, Buffer.from(await blob.arrayBuffer()));
          return { error: null };
        },
        download: async (path) => ({
          data: new Blob([corrupt ? 'other' : files.get(`${bucket}/${path}`)]), error: null,
        }),
      }),
    },
    from: (table) => ({
      select: () => ({ order: () => ({ range: async (first, last) => ({
        data: structuredClone((tables[table] ?? []).slice(first, last + 1)), error: null,
      }) }) }),
      update: (values) => ({ eq: (column, id) => ({ select: async () => {
        writes.push([table, id]);
        Object.assign(tables[table].find((row) => row[column] === id), values);
        return { data: [{ id }], error: null };
      } }) }),
    }),
  };
  return { client, files, writes };
}

const sample = () => ({
  messages: [{ id: 'm1', booking_id: 'b1', attachments: [
    { id: 'a', fileName: 'a.jpg', mimeType: 'image/jpeg', dataUrl: dataUrl() },
    { id: 'b', fileName: 'b.heic', mimeType: 'image/heic', dataUrl: dataUrl('image/heic') },
  ] }],
  pros: [{ id: 'p1', user_id: 'u1', portfolio: [{ id: 'x', caption: 'Sink', imageDataUrl: dataUrl('image/png') }] }],
  bookings: [{ id: 'b1', checklist_state: { preChecklist: [1], serviceProof: {
    before: { dataUrl: dataUrl(), caption: 'old' },
  } } }],
});
const quiet = { log: () => {} };

test('the dry run counts and writes nothing', async () => {
  const tables = sample();
  const { client, files, writes } = fake(tables);
  assert.deepEqual(await movePhotos(client, quiet), { found: 4, moved: 0, skipped: 1, failed: 0 });
  assert.equal(files.size, 0);
  assert.deepEqual(writes, []);
  assert.deepEqual(tables, sample());
});

test('photos move to storage and the rows keep their paths and other values', async () => {
  const tables = sample();
  const { client, files, writes } = fake(tables);
  assert.deepEqual(await movePhotos(client, { apply: true, ...quiet }), { found: 4, moved: 3, skipped: 1, failed: 0 });
  assert.equal(files.size, 3);
  const [moved, left] = tables.messages[0].attachments;
  assert.deepEqual(moved, { id: 'a', fileName: 'a.jpg', mimeType: 'image/jpeg', path: 'bookings/b1/m1/0.jpg' });
  assert.equal(left.dataUrl, dataUrl('image/heic'));
  assert.deepEqual(files.get('booking-chat-photos/bookings/b1/m1/0.jpg'), bytes);
  assert.match(tables.pros[0].portfolio[0].path, /^u1\/[0-9a-f]{32}\.png$/);
  assert.equal(tables.pros[0].portfolio[0].caption, 'Sink');
  assert.equal('imageDataUrl' in tables.pros[0].portfolio[0], false);
  const state = tables.bookings[0].checklist_state;
  assert.deepEqual(state.preChecklist, [1]);
  assert.match(state.serviceProof.before.path, /^bookings\/b1\/before-[0-9a-f]{32}\.jpg$/);
  assert.equal(state.serviceProof.before.dataUrl, '');
  assert.equal(state.serviceProof.before.caption, 'old');

  // A second run finds only what could not move and writes nothing.
  writes.length = 0;
  assert.deepEqual(await movePhotos(client, { apply: true, ...quiet }), { found: 1, moved: 0, skipped: 1, failed: 0 });
  assert.deepEqual(writes, []);
});

test('a row stays unchanged when its file cannot be stored or differs', async () => {
  for (const options of [{ corrupt: true }, { uploadError: 'no space' }]) {
    const tables = sample();
    const { client, writes } = fake(tables, options);
    const totals = await movePhotos(client, { apply: true, ...quiet });
    assert.deepEqual([totals.moved, totals.failed], [0, 3]);
    assert.deepEqual(writes, []);
    assert.deepEqual(tables, sample());
  }
});
