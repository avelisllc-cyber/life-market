import assert from 'node:assert/strict';
import test from 'node:test';
import { clearResolvedBookingConflicts, findNotificationBooking, filterProofNotifications, isConfirmedOrPaidBooking, isOwnPendingPaymentBooking, isProofNotification, isResolvedBookingConflict, isCustomerBooking, isLegacyDemoBooking, SLOT_CONFLICT_MESSAGE, visibleBookingNotifications } from '../lib/lifemarket/booking-display.ts';

test('only the current customer’s pending payment or active hold resolves a conflict', () => {
  const future = new Date(Date.now() + 60000).toISOString();
  const past = new Date(Date.now() - 60000).toISOString();
  assert.equal(isOwnPendingPaymentBooking({ status: 'pending_payment', customer_id: 'customer' }, 'customer'), true);
  assert.equal(isOwnPendingPaymentBooking({ status: 'Pending Pro Confirmation', pendingPayment: true, customerId: 'customer' }, 'customer'), true);
  assert.equal(isOwnPendingPaymentBooking({ status: 'pending', payment_status: 'pending', customer_id: 'customer', hold_expires_at: future }, 'customer'), true);
  assert.equal(isOwnPendingPaymentBooking({ status: 'pending', payment_status: 'pending', customer_id: 'customer', hold_expires_at: past }, 'customer'), false);
  assert.equal(isOwnPendingPaymentBooking({ status: 'cancelled', payment_status: 'pending', customer_id: 'customer', hold_expires_at: future }, 'customer'), false);
  assert.equal(isOwnPendingPaymentBooking({ status: 'pending_payment', customer_id: 'other' }, 'customer'), false);
  assert.equal(isOwnPendingPaymentBooking({ status: 'pending_payment', customer_id: 'customer' }, null), false);
});

test('confirmed or paid bookings are distinguished from pending or cancelled unpaid bookings', () => {
  assert.equal(isConfirmedOrPaidBooking({ status: 'Confirmed' }), true);
  assert.equal(isConfirmedOrPaidBooking({ status: 'confirmed' }), true);
  assert.equal(isConfirmedOrPaidBooking({ status: 'pending', payment_status: 'paid' }), true);
  assert.equal(isConfirmedOrPaidBooking({ status: 'Cancelled', paymentStatus: 'paid' }), true);
  assert.equal(isConfirmedOrPaidBooking({ status: 'Cancelled', paymentStatus: 'pending' }), false);
  assert.equal(isConfirmedOrPaidBooking({ status: 'pending_payment', payment_status: 'pending' }), false);
});

test('cancelled and refunded bookings resolve conflicts without changing confirmation semantics', () => {
  for (const booking of [
    { status: 'cancelled' }, { status: 'Cancelled' },
    { payment_status: 'refunded' }, { paymentStatus: 'refunded' },
    { status: 'confirmed' }, { paymentStatus: 'paid' },
  ]) assert.equal(isResolvedBookingConflict(booking), true);
  assert.equal(isResolvedBookingConflict({ status: 'pending', paymentStatus: 'pending' }), false);
});

test('only resolved booking conflict entries are removed from account sync notices', () => {
  const prefix = 'Some account data could not sync. Saved data remains available on this device. ';
  const conflict = `Booking LM-a: ${SLOT_CONFLICT_MESSAGE}`;
  assert.equal(clearResolvedBookingConflicts(prefix + conflict, ['LM-a']), '');
  assert.equal(clearResolvedBookingConflicts(prefix + conflict + ' Review LM-b: denied', ['LM-a']), prefix + 'Review LM-b: denied');
  assert.equal(clearResolvedBookingConflicts(prefix + conflict, ['LM-b']), prefix + conflict);
  assert.equal(clearResolvedBookingConflicts('Unrelated error', ['LM-a']), 'Unrelated error');
});

test('notification booking references resolve by ID or legacy code without picking a different booking', () => {
  const bookings = [{ id: 'one', code: 'LM-1' }, { id: 'two', code: 'LM-2' }];
  assert.equal(findNotificationBooking({ bookingId: 'two' }, bookings), bookings[1]);
  assert.equal(findNotificationBooking({ bookingCode: 'LM-1' }, bookings), bookings[0]);
  assert.equal(findNotificationBooking({ booking_id: 'two' }, bookings), bookings[1]);
  assert.equal(findNotificationBooking({ bookingId: 'stale', bookingCode: 'LM-1' }, bookings), bookings[0]);
  assert.equal(findNotificationBooking({ bookingId: 'missing' }, bookings), undefined);
  assert.equal(findNotificationBooking({}, bookings), undefined);
});

test('only the two seeded demo bookings are excluded, not guest or preview bookings', () => {
  assert.equal(isLegacyDemoBooking({ id: 'booking-demo-LM-2026-7311', code: 'LM-2026-7311' }), true);
  assert.equal(isLegacyDemoBooking({ id: 'booking-demo-LM-2026-7312', code: 'LM-2026-7312' }), true);
  assert.equal(isLegacyDemoBooking({ id: 'booking-guest', code: 'LM-2026-7311' }), false);
  assert.equal(isLegacyDemoBooking({ code: 'LM-2026-1234' }), false);
});

test('unclaimed guest bookings remain visible during sign-in without including Pro jobs', () => {
  assert.equal(isCustomerBooking({ providerId: 'other-pro' }, 'customer', ['own-pro']), true);
  assert.equal(isCustomerBooking({ providerId: 'own-pro' }, 'customer', ['own-pro']), false);
  assert.equal(isCustomerBooking({ providerId: 'other-pro', customerId: 'customer' }, 'customer', []), true);
  assert.equal(isCustomerBooking({ providerId: 'other-pro', customerId: 'someone-else' }, 'customer', []), false);
});

test('hides orphaned preview and seeded demo notifications without deleting other updates', () => {
  const notifications = [
    { title: 'Test booking confirmed', metadata: { bookingCode: 'stale-preview' } },
    { title: 'New Message', metadata: { bookingCode: 'LM-2026-7311' } },
    { title: 'Test booking confirmed', metadata: { bookingCode: 'current-preview' } },
    { title: 'Booking Confirmed', metadata: { bookingCode: 'old-real' } },
    { title: 'Account update', metadata: {} },
  ];
  assert.deepEqual(visibleBookingNotifications(notifications, [{ code: 'current-preview' }]), notifications.slice(2));
  assert.equal(notifications.length, 5);
});

test('proof notifications are never rendered or counted', () => {
  const proofItems = [
    { type: 'proof', title: 'Before/After Proof Uploaded', body: 'New service proof was added to booking LM-2026-0001.', metadata: { bookingCode: 'LM-2026-0001' } },
    { type: 'message', title: 'New service proof was added to booking LM-2026-0002.', body: 'A message was added to booking LM-2026-0002.', metadata: { bookingCode: 'LM-2026-0002' } },
  ];
  const realItems = [
    { type: 'message', title: 'New Message', body: 'A message was added to booking LM-2026-0003.', metadata: { bookingCode: 'LM-2026-0003' } },
  ];
  const all = [...proofItems, ...realItems];
  assert.equal(isProofNotification(proofItems[0]), true);
  assert.equal(isProofNotification(proofItems[1]), true);
  assert.equal(isProofNotification(realItems[0]), false);
  assert.deepEqual(filterProofNotifications(all), realItems);
  assert.equal(filterProofNotifications(all).length, 1);
});
