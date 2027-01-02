import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

// app/page.tsx is a whole screen and cannot be imported here, so the real merge
// function and the functions it uses are taken out of the file and run.
const NAMES = ['normalizeChatMessages', 'normalizeBookingIdentities', 'hydrateBookingList', 'mergeMessages', 'mergeBookingLists'];
const page = readFileSync(new URL('../app/page.tsx', import.meta.url), 'utf8');
const parsed = ts.createSourceFile('page.tsx', page, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
const source = parsed.statements
  .filter((node) => ts.isFunctionDeclaration(node) && NAMES.includes(node.name?.text))
  .map((node) => node.getText(parsed))
  .join('\n');
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } });
const mergeBookingLists = new Function(
  'createPreServiceChecklist', 'createPostServiceChecklist',
  `${outputText}\nreturn mergeBookingLists;`,
)(() => [], () => []);

const booking = (messages) => ({ id: 'id-1', code: 'LM-1', createdAt: '2027-01-01T09:00:00Z', messages });
const message = (id, minute) => ({
  id, sender: 'pro', text: id, attachments: [], createdAt: `2027-01-01T10:0${minute}:00Z`,
});
const first = message('first', 0);
const whileClosed = message('arrived-while-closed', 1);
const notSent = message('only-on-this-device', 2);

// The app merges in this order: server, saved on the device, on screen.
const open = (server, saved, screen = []) =>
  mergeBookingLists([booking(server)], [booking(saved)], screen)[0];
const ids = (result) => result.messages.map((item) => item.id);

test('a message that arrived while the app was closed shows', () => {
  assert.deepEqual(ids(open([first, whileClosed], [first])), ['first', 'arrived-while-closed']);
});

test('it still shows when the app is opened again', () => {
  const opened = open([first, whileClosed], [first]);
  assert.deepEqual(ids(open([first, whileClosed], opened.messages, [opened])), ['first', 'arrived-while-closed']);
});

test('new server messages and an unsent device message are both kept, oldest first', () => {
  assert.deepEqual(ids(open([first, whileClosed], [first, notSent])),
    ['first', 'arrived-while-closed', 'only-on-this-device']);
});

test('a message in both lists shows once, as the server has it', () => {
  const result = open([{ ...first, text: 'server' }], [{ ...first, text: 'device' }]);
  assert.deepEqual(result.messages.map((item) => item.text), ['server']);
});

test('saved messages stay when the server messages could not be loaded', () => {
  assert.deepEqual(ids(open([], [first, notSent])), ['first', 'only-on-this-device']);
});

// The database's copy of a booking, on top of the merged lists.
const serverSource = parsed.statements
  .filter((node) => (ts.isFunctionDeclaration(node) && node.name?.text === 'applyServerBookings') ||
    (ts.isVariableStatement(node) && node.declarationList.declarations[0].name.getText(parsed) === 'SERVER_FIELDS'))
  .map((node) => node.getText(parsed))
  .join('\n');
const applyServerBookings = new Function(`${ts.transpileModule(serverSource,
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText}\nreturn applyServerBookings;`)();
const full = (changes) => ({ ...booking([]), status: 'Confirmed', paymentStatus: 'paid', ...changes });
const loaded = (server, saved) =>
  applyServerBookings(mergeBookingLists([full(server)], [full(saved)], []), [full(server)])[0];
const items = (completed) => [{ id: 'pre-0', label: 'item', completed }];

test('status and refund come from the server, not from the old device copy', () => {
  const result = loaded(
    { status: 'Completed', paymentStatus: 'partially_refunded', refundedAmount: 40, completedAt: 'done' },
    { status: 'Confirmed', paymentStatus: 'paid', refundedAmount: 0 });
  assert.deepEqual([result.status, result.paymentStatus, result.refundedAmount, result.completedAt],
    ['Completed', 'partially_refunded', 40, 'done']);
});

test('a value the server has cleared is cleared on the device too', () => {
  const result = loaded(
    { refundedAt: undefined, cancelledAt: undefined, refundedAmount: 0 },
    { refundedAt: 'old', cancelledAt: 'old', refundedAmount: 40 });
  assert.deepEqual([result.refundedAt, result.cancelledAt, result.refundedAmount], [undefined, undefined, 0]);
});

test('the server checklist wins, and an empty one keeps the device list', () => {
  assert.equal(loaded({ preChecklist: items(true) }, { preChecklist: items(false) }).preChecklist[0].completed, true);
  assert.equal(loaded({ preChecklist: [] }, { preChecklist: items(true) }).preChecklist[0].completed, true);
});

test('private contact fields and device-only bookings stay as they are', () => {
  const result = loaded({ customerEmail: undefined }, { customerEmail: 'a@example.test', savedAddressId: 'home' });
  assert.deepEqual([result.customerEmail, result.savedAddressId], ['a@example.test', 'home']);
  const local = mergeBookingLists([full({ code: 'LM-local', status: 'Completed' })])[0];
  assert.deepEqual(applyServerBookings([local], [full({})]), [local]);
});
