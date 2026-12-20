import assert from 'node:assert/strict';
import test from 'node:test';
import { adminBookingActionDisabledReason, adminBookingActionMessage, applyConfirmedPartialRefund, calculateAdminBookingOverview, confirmedPartialRefund, isFullyRefunded, isPartialRefundReconciled, loadAdminBookingOverview, loadAdminBookings, mapAdminBookings, parseRefundAmountCents, partialRefundAmountCents, refreshAdminBookingViews, remainingRefundCents, scheduleAdminOverviewRefresh } from '../lib/lifemarket/admin-bookings.ts';

const booking = {
  id: 'booking-1',
  code: 'LM-001',
  customer_id: 'customer-1',
  customer_name: 'Booking customer',
  customer_email: 'booking@example.test',
  provider_id: 'pro-1',
  pro_id: null,
  provider_name: 'Booked Pro',
  category: 'plumbing',
  status: 'confirmed',
  payment_status: 'paid',
  service_date: '2026-01-01',
  preferred_date: '2026-01-02',
  preferred_time_slot: 'morning',
  accepted_date: '2026-01-03',
  accepted_time_slot: 'evening',
  total_amount: '105.00',
  platform_fee: '9.00',
  pro_payout: '91.00',
};
const dispute = { id: 'booking-1', dispute_status: 'opened' };
const payment = { id: 'booking-1', applied_commission_rate: '0.18', commission_amount: '18.00', pro_payout_amount: '82.00' };
const paymentDetails = { id: 'booking-1', stripe_payment_intent_id: 'pi_test', payout_status: 'held', refunded_amount: '5.00' };
const pros = [{ id: 'pro-1', user_id: 'pro-user-1', full_name: 'Pro Name', business_name: 'Pro Business' }];
const profiles = [
  { id: 'customer-1', full_name: 'Account customer', email: 'account@example.test' },
  { id: 'pro-user-1', full_name: 'Pro Account', email: 'pro@example.test' },
];

test('overview separates gross, refunds, net and proportionally adjusted stored commission', () => {
  const row = { id: '1', code: 'LM-1', customer_id: 'customer-1', customer_name: null, customer_email: null, payment_status: 'paid', total_amount: 105, refunded_amount: 35, commission_amount: 18, platform_fee: 9 };
  const result = calculateAdminBookingOverview([
    row,
    { ...row, id: '2', code: 'LM-2', total_amount: 100, refunded_amount: 100, payment_status: 'refunded' },
    { ...row, id: '3', total_amount: 50, refunded_amount: 0, commission_amount: 0 },
    { ...row, id: '4', total_amount: 50, refunded_amount: 0, commission_amount: null, platform_fee: 0 },
  ], profiles, 18);
  assert.equal(result.gross, 305);
  assert.equal(result.refunds, 135);
  assert.equal(result.net, 170);
  assert.equal(result.commission, 21);
  assert.deepEqual(result.refundedCustomers.map(({ code, fullRefund, customerName, customerEmail }) => ({ code, fullRefund, customerName, customerEmail })), [
    { code: 'LM-1', fullRefund: false, customerName: 'Account customer', customerEmail: 'account@example.test' },
    { code: 'LM-2', fullRefund: true, customerName: 'Account customer', customerEmail: 'account@example.test' },
  ]);
  const excess = calculateAdminBookingOverview([{ ...row, refunded_amount: 110 }], [], 18);
  assert.equal(excess.net, 0);
  assert.equal(excess.commission, 0);
  assert.throws(() => calculateAdminBookingOverview([{ ...row, refunded_amount: null }], [], 18), /Invalid refunded amount/);
});

test('overview loads all pages and fills missing customer details', async () => {
  const rows = Array.from({ length: 1001 }, (_, index) => ({
    id: String(index).padStart(4, '0'), code: `LM-${index}`, customer_id: 'customer-1',
    customer_name: null, customer_email: null, payment_status: 'paid', total_amount: 1,
    refunded_amount: index === 0 ? 0.25 : 0, commission_amount: 0.18, platform_fee: 0,
  }));
  let bookingQueries = 0;
  const client = {
    from() {
      let afterId = null;
      return {
        select() { return this; }, order() { return this; }, limit() { return this; },
        gt(field, value) { afterId = value; return this; },
        async in(field, values) { assert.deepEqual(values, ['customer-1']); return { data: profiles.slice(0, 1), error: null }; },
        then(resolve, reject) {
          bookingQueries++;
          return Promise.resolve({ data: rows.filter((row) => afterId === null || row.id > afterId).slice(0, 500), error: null }).then(resolve, reject);
        },
      };
    },
  };
  const result = await loadAdminBookingOverview(client, 18);
  assert.equal(result.count, 1001);
  assert.equal(result.gross, 1001);
  assert.equal(result.refunds, 0.25);
  assert.equal(result.refundedCustomers[0].customerEmail, 'account@example.test');
  assert.equal(bookingQueries, 4);
});

test('overview automatically refreshes while visible, reports errors and stops on cleanup', async (t) => {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else delete globalThis.window;
    if (originalDocument) Object.defineProperty(globalThis, 'document', originalDocument); else delete globalThis.document;
  });
  let tick;
  let visibilityChange;
  let cleared = false;
  globalThis.window = {
    setInterval(callback, delay) { assert.equal(delay, 15000); tick = callback; return 42; },
    clearInterval(id) { assert.equal(id, 42); cleared = true; },
  };
  globalThis.document = {
    visibilityState: 'visible',
    addEventListener(name, callback) { assert.equal(name, 'visibilitychange'); visibilityChange = callback; },
    removeEventListener(name, callback) { assert.equal(callback, visibilityChange); visibilityChange = null; },
  };
  let resolveLoad;
  let rejectLoad;
  let count = 0;
  const results = [];
  const errors = [];
  const stop = scheduleAdminOverviewRefresh(
    () => { count++; return new Promise((resolve, reject) => { resolveLoad = resolve; rejectLoad = reject; }); },
    (overview) => results.push(overview),
    (error) => errors.push(error),
  );
  tick();
  tick();
  assert.equal(count, 1);
  resolveLoad({ refunds: 35 });
  await new Promise(setImmediate);
  assert.deepEqual(results, [{ refunds: 35 }]);
  document.visibilityState = 'hidden';
  tick();
  assert.equal(count, 1);
  document.visibilityState = 'visible';
  visibilityChange();
  assert.equal(count, 2);
  rejectLoad(new Error('Unavailable'));
  await new Promise(setImmediate);
  assert.equal(errors[0].message, 'Unavailable');
  tick();
  assert.equal(count, 3);
  stop();
  resolveLoad({ refunds: 50 });
  await new Promise(setImmediate);
  assert.deepEqual(results, [{ refunds: 35 }]);
  assert.equal(errors.length, 1);
  assert.equal(cleared, true);
  assert.equal(visibilityChange, null);
});

test('refund action messages distinguish confirmed, pending, unpaid, and conflicting outcomes', () => {
  assert.equal(adminBookingActionMessage(booking, 'full_refund', 200, { refundState: 'succeeded' }), 'Full refund completed for LM-001.');
  assert.equal(adminBookingActionMessage(booking, 'partial_refund', 200, { refundState: 'succeeded' }), 'Partial refund completed for LM-001.');
  assert.equal(adminBookingActionMessage(booking, 'partial_refund', 200, { refundState: 'succeeded' }, 1250), 'Partial refund completed for LM-001 ($12.50).');
  assert.equal(adminBookingActionMessage(booking, 'hold_payout', 200, {}), 'Payout held for LM-001. No funds were moved.');
  assert.equal(adminBookingActionMessage(booking, 'release_payout', 200, {}), 'Payout released for LM-001. No funds were moved.');
  assert.match(adminBookingActionMessage(booking, 'full_refund', 200, { refundState: 'pending', message: 'Stripe refund is pending.' }), /pending/);
  assert.match(adminBookingActionMessage(booking, 'full_refund', 200, { refundState: 'pending' }), /not been confirmed/);
  assert.match(adminBookingActionMessage(booking, 'full_refund', 200, { message: 'Unpaid draft cancelled; no payment was refunded.' }), /no payment was refunded/);
  assert.match(adminBookingActionMessage(booking, 'full_refund', 409, { error: 'Another refund is pending.' }), /LM-001: Another refund is pending.*refreshed booking/);
  assert.match(adminBookingActionMessage(booking, 'hold_payout', 409, { code: 'PAYOUT_CONFLICT', message: 'Payout changed.' }), /PAYOUT_CONFLICT.*Payout changed/);
  assert.match(adminBookingActionMessage({ ...booking, code: null }, 'full_refund', 409, {}), /booking-1/);
});

test('action disabling explains refunded, payout, pending, and unavailable states', () => {
  const row = { paymentDetailsAvailable: true, paymentStatus: 'refunded', payoutStatus: 'held', pendingRefund: null, hasPaymentIntent: true, totalAmount: 100, refundedAmount: 0 };
  assert.match(adminBookingActionDisabledReason(row, 'full_refund', false), /fully refunded/);
  assert.match(adminBookingActionDisabledReason(row, 'partial_refund', false), /fully refunded/);
  assert.match(adminBookingActionDisabledReason(row, 'hold_payout', false), /Locked: fully refunded/);
  assert.match(adminBookingActionDisabledReason(row, 'release_payout', false), /Locked: fully refunded/);
  assert.match(adminBookingActionDisabledReason({ ...row, paymentStatus: 'paid' }, 'hold_payout', false), /already held/);
  assert.equal(adminBookingActionDisabledReason({ ...row, paymentStatus: 'paid' }, 'release_payout', false), null);
  assert.match(adminBookingActionDisabledReason({ ...row, paymentStatus: 'paid', payoutStatus: 'released' }, 'release_payout', false), /already released/);
  assert.equal(adminBookingActionDisabledReason({ ...row, paymentStatus: 'paid' }, 'partial_refund', false), null);
  assert.match(adminBookingActionDisabledReason({ ...row, paymentStatus: 'paid', paymentDetailsAvailable: false }, 'hold_payout', false), /unavailable/);
  assert.match(adminBookingActionDisabledReason(row, 'release_payout', true), /progress/);
  const pending = { ...row, paymentStatus: 'paid', pendingRefund: { action: 'partial_refund', amount_cents: 500, reason: 'Reason' } };
  assert.equal(adminBookingActionDisabledReason(pending, 'partial_refund', false), null);
  assert.match(adminBookingActionDisabledReason(pending, 'full_refund', false), /pending/);
});

test('fully refunded amount or status locks both payout actions without treating unknown amounts as zero', () => {
  const row = { paymentDetailsAvailable: true, paymentStatus: 'paid', payoutStatus: 'not_held', pendingRefund: null, hasPaymentIntent: true, totalAmount: 100, refundedAmount: 100 };
  for (const action of ['hold_payout', 'release_payout']) {
    assert.match(adminBookingActionDisabledReason(row, action, false), /Locked: fully refunded/);
    assert.match(adminBookingActionDisabledReason({ ...row, refundedAmount: 101 }, action, false), /Locked: fully refunded/);
    assert.equal(adminBookingActionDisabledReason({ ...row, refundedAmount: 99.99 }, action, false), null);
  }
  assert.equal(isFullyRefunded('refunded', null, null), true);
  assert.equal(isFullyRefunded('paid', '0.00', '0.00'), true);
  assert.equal(isFullyRefunded('paid', '10.00', '10.00'), true);
  assert.equal(isFullyRefunded('paid', 10, null), false);
  assert.equal(isFullyRefunded('paid', null, 0), false);
  assert.equal(isFullyRefunded('paid', 0, ''), false);
});

test('partial refund amounts use exact cents and require known remaining amounts', () => {
  for (const [value, expected] of [['0.01', 1], ['12.5', 1250], ['12.50', 1250], ['0', null], ['1.001', null], ['-1', null], ['', null], ['1e2', null], ['9007199254740992', null]]) {
    assert.equal(parseRefundAmountCents(value), expected);
  }
  assert.equal(remainingRefundCents({ totalAmount: 100.1, refundedAmount: 20.05 }), 8005);
  assert.equal(remainingRefundCents({ totalAmount: 10, refundedAmount: null }), null);
  assert.equal(remainingRefundCents({ totalAmount: 10, refundedAmount: 11 }), 0);
  assert.equal(partialRefundAmountCents('9.99', 1000), 999);
  assert.equal(partialRefundAmountCents('10.00', 1000), null);
  assert.equal(partialRefundAmountCents('10.01', 1000), null);
  assert.equal(partialRefundAmountCents('1.00', null), null);
  assert.equal(partialRefundAmountCents('5.00', 100, 500), 500);
  assert.equal(partialRefundAmountCents('5.01', 100, 500), null);
  const row = { paymentDetailsAvailable: true, paymentStatus: 'paid', payoutStatus: 'held', pendingRefund: null, hasPaymentIntent: true, totalAmount: 1, refundedAmount: 0.99 };
  assert.match(adminBookingActionDisabledReason(row, 'partial_refund', false), /No partial refund amount/);
  assert.match(adminBookingActionDisabledReason({ ...row, hasPaymentIntent: false }, 'partial_refund', false), /No Stripe payment/);
});

test('confirmed partial refund updates a stale row and shows the exact cumulative balance', () => {
  const [row] = mapAdminBookings([booking], pros, profiles, [dispute], [payment], [paymentDetails]);
  const result = { refundState: 'succeeded', refundAmountCents: 3500, refundedAmountCents: 4000, remainingAmountCents: 6500 };
  const confirmation = confirmedPartialRefund(row, result, 3500);
  assert.deepEqual(confirmation, { refundAmountCents: 3500, refundedAmountCents: 4000, remainingAmountCents: 6500 });
  assert.equal(adminBookingActionMessage(row, 'partial_refund', 200, result, 3500, confirmation), 'Partial refund of $35.00 completed for LM-001 (Total refunded: $40.00 / Remaining: $65.00).');
  assert.equal(applyConfirmedPartialRefund(row, confirmation).refundedAmount, 40);
  assert.equal(isPartialRefundReconciled(row, confirmation), false);
  const updated = { ...row, refundedAmount: 50 };
  assert.equal(applyConfirmedPartialRefund(updated, confirmation), updated);
  assert.equal(isPartialRefundReconciled(updated, confirmation), true);
  assert.equal(isPartialRefundReconciled({ ...updated, pendingRefund: { action: 'partial_refund', amount_cents: 3500 } }, confirmation), false);
  assert.equal(confirmedPartialRefund(row, { ...result, refundState: 'pending' }, 3500), null);
  assert.equal(confirmedPartialRefund(row, { ...result, remainingAmountCents: 6501 }, 3500), null);
  assert.equal(confirmedPartialRefund(row, result, 3499), null);
  const fullyRefunded = { ...row, paymentStatus: 'paid', refundedAmount: 105 };
  assert.equal(remainingRefundCents(fullyRefunded), 0);
  assert.match(adminBookingActionDisabledReason(fullyRefunded, 'full_refund', false), /fully refunded/);
  assert.match(adminBookingActionDisabledReason(fullyRefunded, 'partial_refund', false), /fully refunded/);
  const completed = applyConfirmedPartialRefund(row, { refundAmountCents: 3500, refundedAmountCents: 10500, remainingAmountCents: 0 });
  assert.equal(completed.paymentStatus, 'refunded');
  assert.match(adminBookingActionDisabledReason(completed, 'full_refund', false), /fully refunded/);
});

test('action refresh reloads list and overview, reporting either failure', async () => {
  const calls = [];
  const list = async () => { calls.push('list'); return { notice: '', failed: false }; };
  const overview = async () => { calls.push('overview'); };
  assert.deepEqual(await refreshAdminBookingViews(list, overview), { notice: '', failed: false });
  assert.deepEqual(calls, ['list', 'overview']);
  const failedList = await refreshAdminBookingViews(async () => ({ notice: 'List unavailable.', failed: true }), overview);
  assert.equal(failedList.failed, true);
  assert.match(failedList.notice, /List unavailable.*Reload before retrying/);
  const failedOverview = await refreshAdminBookingViews(list, async () => { throw new Error('Overview unavailable.'); });
  assert.equal(failedOverview.failed, true);
  assert.match(failedOverview.notice, /Overview unavailable.*Reload before retrying/);
});

test('maps customer and Pro identities, accepted schedule, checkout amounts and dispute status', () => {
  const [result] = mapAdminBookings([booking], pros, profiles, [dispute], [payment]);
  assert.equal(result.customerName, 'Booking customer');
  assert.equal(result.customerEmail, 'booking@example.test');
  assert.equal(result.customerId, 'customer-1');
  assert.equal(result.customerAccountName, 'Account customer');
  assert.equal(result.customerAccountEmail, 'account@example.test');
  assert.equal(result.providerName, 'Pro Name');
  assert.equal(result.providerBusiness, 'Pro Business');
  assert.equal(result.providerId, 'pro-1');
  assert.equal(result.providerUserId, 'pro-user-1');
  assert.equal(result.providerEmail, 'pro@example.test');
  assert.equal(result.category, 'plumbing');
  assert.equal(result.serviceDate, '2026-01-03');
  assert.equal(result.timeSlot, 'evening');
  assert.equal(result.totalAmount, 105);
  assert.equal(result.commissionRate, 0.18);
  assert.equal(result.commissionAmount, 18);
  assert.equal(result.payoutAmount, 82);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.paymentStatus, 'paid');
  assert.equal(result.disputeStatus, 'opened');
  assert.equal(result.disputeAvailable, true);
});

test('falls back to profile and legacy booking fields without losing zero amounts', () => {
  const [result] = mapAdminBookings([{
    ...booking,
    customer_name: ' ',
    customer_email: null,
    provider_id: null,
    pro_id: 'pro-1',
    accepted_date: null,
    accepted_time_slot: null,
  }], pros, profiles, [dispute], [{ ...payment, commission_amount: 0, pro_payout_amount: null }]);
  assert.equal(result.customerName, 'Account customer');
  assert.equal(result.customerEmail, 'account@example.test');
  assert.equal(result.providerId, 'pro-1');
  assert.equal(result.serviceDate, '2026-01-02');
  assert.equal(result.timeSlot, 'morning');
  assert.equal(result.commissionAmount, 0);
  assert.equal(result.payoutAmount, 91);
});

test('retains booking snapshots when related records are missing', () => {
  const [result] = mapAdminBookings([{
    ...booking,
    customer_name: null,
    customer_email: null,
    total_amount: null,
    platform_fee: null,
    pro_payout: null,
  }], [], [], [{ id: booking.id, dispute_status: null }], []);
  assert.equal(result.customerName, null);
  assert.equal(result.providerName, 'Booked Pro');
  assert.equal(result.providerEmail, null);
  assert.equal(result.totalAmount, null);
  assert.equal(result.commissionAmount, null);
  assert.equal(result.payoutAmount, null);
  assert.equal(result.disputeStatus, null);
  assert.equal(result.disputeAvailable, true);
});

function fakeSupabase({ disputeResult, checkoutResult, paymentResult = { data: [paymentDetails], error: null }, pendingResult = { data: [], error: null } }) {
  const selections = [];
  return {
    selections,
    from(table) {
      return {
        select(columns) {
          selections.push({ table, columns });
          return {
            order() {
              return { async limit() { return { data: [booking], error: null }; } };
            },
            eq() {
              return { async in() { return pendingResult; } };
            },
            async in() {
              if (table === 'pros') return { data: pros, error: null };
              if (table === 'profiles') return { data: profiles, error: null };
              if (columns.includes('dispute_status')) return disputeResult;
              if (columns.includes('commission_amount')) return checkoutResult;
              if (columns.includes('payout_status')) return paymentResult;
              throw new Error(`Unexpected selection: ${columns}`);
            },
          };
        },
      };
    },
  };
}

test('missing dispute column leaves bookings and checkout details visible', async () => {
  const client = fakeSupabase({
    disputeResult: { data: null, error: { message: 'column bookings.dispute_status does not exist' } },
    checkoutResult: { data: [payment], error: null },
  });

  const result = await loadAdminBookings(client);
  assert.equal(result.error, null);
  assert.equal(result.bookings.length, 1);
  assert.equal(result.bookings[0].customerName, 'Booking customer');
  assert.equal(result.bookings[0].providerEmail, 'pro@example.test');
  assert.equal(result.bookings[0].disputeAvailable, false);
  assert.equal(result.bookings[0].commissionAmount, 18);
  assert.match(result.notices.join(' '), /Dispute statuses are unavailable/);
  assert.doesNotMatch(client.selections[0].columns, /dispute_status|commission_amount|pro_payout_amount/);
});

test('null dispute status remains distinguishable from unavailable checkout fields', async () => {
  const client = fakeSupabase({
    disputeResult: { data: [{ id: booking.id, dispute_status: null }], error: null },
    checkoutResult: { data: null, error: { message: 'column commission_amount does not exist' } },
  });
  const result = await loadAdminBookings(client);
  assert.equal(result.bookings.length, 1);
  assert.equal(result.bookings[0].disputeAvailable, true);
  assert.equal(result.bookings[0].disputeStatus, null);
  assert.equal(result.bookings[0].commissionAmount, 9);
  assert.equal(result.bookings[0].payoutAmount, 91);
  assert.match(result.notices.join(' '), /Detailed checkout amounts are unavailable/);
});

test('a missing dispute row is unavailable rather than an unset dispute', async () => {
  const client = fakeSupabase({
    disputeResult: { data: [], error: null },
    checkoutResult: { data: [payment], error: null },
  });
  const result = await loadAdminBookings(client);
  assert.equal(result.bookings.length, 1);
  assert.equal(result.bookings[0].disputeAvailable, false);
  assert.equal(result.bookings[0].disputeStatus, null);
  assert.match(result.notices.join(' '), /Some dispute statuses were not returned/);
});

test('exposes persisted payment state and the exact pending refund for safe retry', async () => {
  const pending = { booking_id: booking.id, action: 'partial_refund', amount_cents: 500 };
  const client = fakeSupabase({
    disputeResult: { data: [dispute], error: null },
    checkoutResult: { data: [payment], error: null },
    pendingResult: { data: [pending], error: null },
  });
  const { bookings } = await loadAdminBookings(client);
  assert.equal(bookings[0].hasPaymentIntent, true);
  assert.equal(bookings[0].payoutStatus, 'held');
  assert.equal(bookings[0].refundedAmount, 5);
  assert.deepEqual(bookings[0].pendingRefund, pending);
});

test('disables payment actions if pending refunds cannot be checked', async () => {
  const client = fakeSupabase({
    disputeResult: { data: [dispute], error: null },
    checkoutResult: { data: [payment], error: null },
    pendingResult: { data: null, error: { message: 'permission denied' } },
  });
  const result = await loadAdminBookings(client);
  assert.equal(result.bookings[0].paymentDetailsAvailable, false);
  assert.match(result.notices.join(' '), /Payment actions are disabled/);
});
