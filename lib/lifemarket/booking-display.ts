type BookingIdentity = { id?: string; code: string };
export const SLOT_CONFLICT_MESSAGE =
  'That Pro was just booked or marked unavailable for the selected date and time. Please choose another slot.';
const ACCOUNT_SYNC_PREFIX = 'Some account data could not sync. Saved data remains available on this device. ';

export function isConfirmedOrPaidBooking(booking: {
  status?: unknown;
  paymentStatus?: unknown;
  payment_status?: unknown;
}): boolean {
  return booking.status === 'confirmed' || booking.status === 'Confirmed' ||
    booking.paymentStatus === 'paid' || booking.payment_status === 'paid';
}

export function isResolvedBookingConflict(booking: {
  status?: unknown;
  paymentStatus?: unknown;
  payment_status?: unknown;
}): boolean {
  return isConfirmedOrPaidBooking(booking) ||
    booking.status === 'cancelled' || booking.status === 'Cancelled' ||
    booking.paymentStatus === 'refunded' || booking.payment_status === 'refunded';
}

export function isOwnPendingPaymentBooking(booking: {
  status?: unknown;
  pendingPayment?: unknown;
  customerId?: unknown;
  customer_id?: unknown;
  paymentStatus?: unknown;
  payment_status?: unknown;
  holdExpiresAt?: unknown;
  hold_expires_at?: unknown;
}, userId: string | null): boolean {
  if (!userId || (booking.customerId ?? booking.customer_id) !== userId) return false;
  if (booking.status === 'pending_payment' ||
      (booking.status === 'Pending Pro Confirmation' && booking.pendingPayment === true)) return true;
  const hold = booking.holdExpiresAt ?? booking.hold_expires_at;
  return (booking.status === 'pending' || booking.status === 'Pending Pro Confirmation') &&
    (booking.paymentStatus ?? booking.payment_status) === 'pending' &&
    typeof hold === 'string' && Date.parse(hold) > Date.now();
}

export function clearResolvedBookingConflicts(message: string, codes: string[]): string {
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

const PROOF_TITLE_PATTERNS = [
  /before\s*\/\s*after\s*proof\s*uploaded/i,
  /service\s*proof/i,
];

const PROOF_BODY_PATTERNS = [
  /service\s*proof/i,
  /before\s*\/\s*after\s*proof/i,
];

export function isProofNotification(notification: {
  type?: string;
  title?: string;
  body?: string;
  metadata?: Record<string, unknown>;
}): boolean {
  if (!notification) return false;
  const type = String(notification.type ?? "").toLowerCase();
  if (type.includes("proof") || type.includes("before_after")) return true;
  const title = String(notification.title ?? "");
  const body = String(notification.body ?? "");
  if (PROOF_TITLE_PATTERNS.some((pattern) => pattern.test(title))) return true;
  if (PROOF_BODY_PATTERNS.some((pattern) => pattern.test(body))) return true;
  const metadata = notification.metadata ?? {};
  for (const value of Object.values(metadata)) {
    if (typeof value !== "string") continue;
    if (PROOF_BODY_PATTERNS.some((pattern) => pattern.test(value))) return true;
  }
  return false;
}

export function filterProofNotifications<T extends {
  type?: string;
  title?: string;
  body?: string;
  metadata?: Record<string, unknown>;
}>(notifications: T[]): T[] {
  return notifications.filter((notification) => !isProofNotification(notification));
}

export function removeProofNotificationsFromStorage(key: string): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    const kept = filterProofNotifications(parsed as never[]);
    if (kept.length === parsed.length) return;
    window.localStorage.setItem(key, JSON.stringify(kept));
  } catch {
    // Ignore corrupted storage.
  }
}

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
