import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { clearAccountData, readOwnPortfolio, saveOwnPortfolio, syncDeviceOwner } from '../lib/device-data.ts';

const PORTFOLIOS = 'life-market-pro-portfolios';
const photos = [{ id: 'portfolio-1', imageDataUrl: 'data:image/png;base64,AAAA', caption: 'Kitchen' }];

function createStorage(initial = {}) {
  const records = new Map(Object.entries(initial));
  return {
    get length() { return records.size; },
    key: (index) => [...records.keys()][index] ?? null,
    getItem: (key) => records.get(key) ?? null,
    setItem: (key, value) => { records.set(key, String(value)); },
    removeItem: (key) => { records.delete(key); },
    keys: () => [...records.keys()].sort(),
  };
}

const signIn = (storage, userId, seenUserId = null) =>
  syncDeviceOwner(storage, { event: 'SIGNED_IN', userId, seenUserId, hasStoredSession: true });
const signOut = (storage, seenUserId = null) =>
  syncDeviceOwner(storage, { event: 'SIGNED_OUT', userId: null, seenUserId, hasStoredSession: false });

test('a saved portfolio is shown only to the account that added it', () => {
  const storage = createStorage();
  signIn(storage, 'account-a');
  saveOwnPortfolio(storage, 'pro-a', 'account-a', photos);
  signOut(storage, 'account-a');

  // Signed out, then another account on the same device.
  assert.equal(readOwnPortfolio(storage, 'pro-a', null), null);
  signIn(storage, 'account-b');
  assert.equal(readOwnPortfolio(storage, 'pro-a', 'account-b'), null);
  assert.equal(readOwnPortfolio(storage, 'pro-a', 'account-b', 'pro-b'), null);

  // The owner signs back in and still has it.
  signOut(storage, 'account-b');
  signIn(storage, 'account-a');
  assert.deepEqual(readOwnPortfolio(storage, 'pro-a', 'account-a', 'pro-a'), photos);
  assert.deepEqual(readOwnPortfolio(storage, 'pro-a', 'account-a'), photos);
});

test('two Pro accounts on one device keep separate portfolios', () => {
  const storage = createStorage();
  const other = [{ ...photos[0], id: 'portfolio-2' }];
  saveOwnPortfolio(storage, 'pro-a', 'account-a', photos);
  saveOwnPortfolio(storage, 'pro-b', 'account-b', other);
  assert.deepEqual(readOwnPortfolio(storage, 'pro-a', 'account-a'), photos);
  assert.deepEqual(readOwnPortfolio(storage, 'pro-b', 'account-b'), other);
  assert.equal(readOwnPortfolio(storage, 'pro-b', 'account-a'), null);
});

test('a portfolio saved before owners were recorded goes only to that Pro account', () => {
  const storage = createStorage({ [PORTFOLIOS]: JSON.stringify({ 'pro-a': photos }) });
  assert.equal(readOwnPortfolio(storage, 'pro-a', null, 'pro-a'), null);
  assert.equal(readOwnPortfolio(storage, 'pro-a', 'account-b', 'pro-b'), null);
  assert.equal(readOwnPortfolio(storage, 'pro-a', 'account-b'), null);
  assert.deepEqual(readOwnPortfolio(storage, 'pro-a', 'account-a', 'pro-a'), photos);
});

test('damaged portfolio data shows nothing and is not overwritten', () => {
  const storage = createStorage({ [PORTFOLIOS]: 'not json' });
  assert.equal(readOwnPortfolio(storage, 'pro-a', 'account-a', 'pro-a'), null);
  assert.throws(() => saveOwnPortfolio(storage, 'pro-a', 'account-a', photos));
  assert.equal(storage.getItem(PORTFOLIOS), 'not json');
});

const accountData = () => ({
  'life-market-bookings': JSON.stringify([{ code: 'LM-1', customerId: 'account-a', customerAddress: '1 Main St' }]),
  'life-market-customer-reviews': '[]',
  'life-market-booking-sync-conflicts': '[]',
  'life-market-saved-addresses': '[]',
  'life-market-notifications': '[]',
  'life-market-favorites': '["pro-1"]',
  'life-market-saved-pros': '[]',
  'life-market-storefront-settings': '{}',
  'life-market-pro-badges': '[]',
  'life-market-availability:pro-1': '{}',
  'life-market-pro-applications': '[]',
  'life-market-language': 'es',
  [PORTFOLIOS]: '{}',
  'someone-elses-key': '1',
});
const KEPT = ['life-market-language', PORTFOLIOS, 'someone-elses-key'].sort();

test('signing out removes account data and keeps the language and portfolios', () => {
  const storage = createStorage(accountData());
  signIn(storage, 'account-a');
  assert.equal(signOut(storage, 'account-a'), true);
  assert.deepEqual(storage.keys(), KEPT);
});

test('a second tab reloads after another tab already removed the data', () => {
  const storage = createStorage();
  assert.equal(signOut(storage, 'account-a'), true);
});

test('a sign-in that ended while the app was closed is cleared on the next start', () => {
  const start = { event: 'INITIAL_SESSION', userId: null, seenUserId: null, hasStoredSession: false };
  const marked = createStorage({ ...accountData(), 'life-market-data-owner': 'account-a' });
  assert.equal(syncDeviceOwner(marked, start), true);
  assert.deepEqual(marked.keys(), KEPT);

  // Left behind before this check existed: there is no owner marker yet.
  const unmarked = createStorage(accountData());
  assert.equal(syncDeviceOwner(unmarked, start), true);
  assert.deepEqual(unmarked.keys(), KEPT);
  assert.equal(syncDeviceOwner(unmarked, start), false, 'must not reload again');
});

test('being offline with an expired token is not a sign-out', () => {
  const storage = createStorage(accountData());
  assert.equal(syncDeviceOwner(storage, { event: 'INITIAL_SESSION', userId: null, seenUserId: null, hasStoredSession: true }), false);
  assert.notEqual(storage.getItem('life-market-bookings'), null);
});

test('guest data is kept, including when the guest then signs in', () => {
  const guest = { 'life-market-bookings': JSON.stringify([{ code: 'LM-GUEST' }]), 'life-market-favorites': '["pro-1"]' };
  const storage = createStorage(guest);
  assert.equal(syncDeviceOwner(storage, { event: 'INITIAL_SESSION', userId: null, seenUserId: null, hasStoredSession: false }), false);
  assert.equal(signIn(storage, 'account-a'), false);
  assert.equal(storage.getItem('life-market-bookings'), guest['life-market-bookings']);
  assert.equal(storage.getItem('life-market-favorites'), guest['life-market-favorites']);
});

test('a different account never inherits the previous account’s data', () => {
  const storage = createStorage({ ...accountData(), 'life-market-data-owner': 'account-a' });
  assert.equal(signIn(storage, 'account-b'), true);
  assert.equal(storage.getItem('life-market-bookings'), null);
  assert.equal(signIn(storage, 'account-b', 'account-b'), false);

  // A tab still showing account A reloads even though the owner is already B.
  assert.equal(signIn(storage, 'account-b', 'account-a'), true);
});

test('clearing twice is harmless', () => {
  const storage = createStorage(accountData());
  clearAccountData(storage);
  clearAccountData(storage);
  assert.deepEqual(storage.keys(), KEPT);
});

// The ownership rule only holds if nothing reads saved portfolios around it.
test('no screen reads saved portfolios directly', () => {
  const offenders = ['../app/', '../lib/'].flatMap((folder) => {
    const root = new URL(folder, import.meta.url);
    return readdirSync(root, { recursive: true })
      .filter((file) => /\.tsx?$/.test(file) && !file.endsWith('device-data.ts'))
      .filter((file) => /getItem\(\s*['"]life-market-pro-portfolios/.test(
        readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8'),
      ))
      .map((file) => `${folder}${file}`);
  });
  assert.deepEqual(offenders, []);
});
