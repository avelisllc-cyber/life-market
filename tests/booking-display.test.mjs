import assert from 'node:assert/strict';
import test from 'node:test';
import { clearConfirmedBookingConflicts, findNotificationBooking, isCustomerBooking, isLegacyDemoBooking, SLOT_CONFLICT_MESSAGE, visibleBookingNotifications } from '../lib/lifemarket/booking-display.ts';

test('only confirmed booking conflict entries are removed from account sync notices', () => {
  const prefix = 'Some account data could not sync. Saved data remains available on this device. ';
  const conflict = `Booking LM-a: ${SLOT_CONFLICT_MESSAGE}`;
  assert.equal(clearConfirmedBookingConflicts(prefix + conflict, ['LM-a']), '');
  assert.equal(clearConfirmedBookingConflicts(prefix + conflict + ' Review LM-b: denied', ['LM-a']), prefix + 'Review LM-b: denied');
  assert.equal(clearConfirmedBookingConflicts(prefix + conflict, ['LM-b']), prefix + conflict);
  assert.equal(clearConfirmedBookingConflicts('Unrelated error', ['LM-a']), 'Unrelated error');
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
