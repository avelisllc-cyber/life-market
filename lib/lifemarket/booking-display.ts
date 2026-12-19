type BookingIdentity = { id?: string; code: string };
export const SLOT_CONFLICT_MESSAGE =
  'That Pro was just booked or marked unavailable for the selected date and time. Please choose another slot.';
const ACCOUNT_SYNC_PREFIX = 'Some account data could not sync. Saved data remains available on this device. ';

export function clearConfirmedBookingConflicts(message: string, codes: string[]): string {
  if (!message.startsWith(ACCOUNT_SYNC_PREFIX)) return message;
  let remaining = message.slice(ACCOUNT_SYNC_PREFIX.length);
  for (const code of codes) {
    remaining = remaining.replace(`Booking ${code}: ${SLOT_CONFLICT_MESSAGE}`, '').trim();
  }
  return remaining ? ACCOUNT_SYNC_PREFIX + remaining : '';
}

type NotificationIdentity = {
  title: string;
  metadata: Record<string, unknown>;
};

export function findNotificationBooking<T extends BookingIdentity>(
  metadata: Record<string, unknown>,
  bookings: T[],
): T | undefined {
  const id = typeof metadata.bookingId === 'string' ? metadata.bookingId : metadata.booking_id;
  const code = typeof metadata.bookingCode === 'string' ? metadata.bookingCode : metadata.booking_code;
  return bookings.find((booking) => typeof id === 'string' && id !== '' && booking.id === id)
    ?? bookings.find((booking) => typeof code === 'string' && code !== '' && booking.code === code);
}

const LEGACY_DEMO_IDS = new Set([
  'booking-demo-LM-2026-7311',
  'booking-demo-LM-2026-7312',
]);
const LEGACY_DEMO_CODES = new Set(['LM-2026-7311', 'LM-2026-7312']);

export function isLegacyDemoBooking(booking: { id?: string }): boolean {
  return Boolean(booking.id && LEGACY_DEMO_IDS.has(booking.id));
}

export function isCustomerBooking(
  booking: { customerId?: string; providerId: string },
  userId: string | null,
  ownProIds: string[],
): boolean {
  return booking.customerId
    ? booking.customerId === userId
    : !ownProIds.includes(booking.providerId);
}

export function visibleBookingNotifications<T extends NotificationIdentity>(
  notifications: T[],
  bookings: BookingIdentity[],
): T[] {
  const codes = new Set(bookings.map((booking) => booking.code));
  return notifications.filter((notification) => {
    const code = notification.metadata.bookingCode;
    if (typeof code !== 'string' || codes.has(code)) return true;
    return !LEGACY_DEMO_CODES.has(code) && notification.title !== 'Test booking confirmed';
  });
}
