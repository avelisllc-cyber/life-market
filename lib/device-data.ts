// What this device keeps for an account, and when it is removed.
import type { PortfolioItem } from './lifeMarket';

const PREFIX = 'life-market-';
const OWNER_KEY = 'life-market-data-owner';
const PORTFOLIOS_KEY = 'life-market-pro-portfolios';
// Kept after sign-out. A portfolio exists only on this device, and only the
// account that added it can read it (see readOwnPortfolio). Checklist ticks
// that are not in the database yet are filed by account and sent only by it.
const KEPT_KEYS = new Set(['life-market-language', PORTFOLIOS_KEY, 'life-market-checklist-sync']);

type DeviceStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;

export function clearAccountData(storage: DeviceStorage): void {
  const keys = Array.from({ length: storage.length }, (_, index) => storage.key(index));
  for (const key of keys) {
    if (key?.startsWith(PREFIX) && !KEPT_KEYS.has(key)) storage.removeItem(key);
  }
}

// Only a signed-in account puts a customer ID on a booking.
function hasAccountBookings(storage: DeviceStorage): boolean {
  try {
    const bookings: unknown = JSON.parse(storage.getItem('life-market-bookings') ?? '[]');
    return Array.isArray(bookings) && bookings.some((booking) => Boolean(booking?.customerId));
  } catch {
    return false;
  }
}

/**
 * Call on every auth event. Returns true when an account's data was removed, so
 * the page must reload to drop what it still holds in memory. `seenUserId` is
 * the account this tab was last showing.
 */
export function syncDeviceOwner(
  storage: DeviceStorage,
  { event, userId, seenUserId, hasStoredSession }: {
    event: string;
    userId: string | null;
    seenUserId: string | null;
    hasStoredSession: boolean;
  },
): boolean {
  const owner = storage.getItem(OWNER_KEY);
  if (userId) {
    const switched = [owner, seenUserId].some((id) => id && id !== userId);
    if (switched) clearAccountData(storage);
    try {
      storage.setItem(OWNER_KEY, userId);
    } catch {
      // Storage is full or blocked: there is nothing new to protect.
    }
    return switched;
  }
  // A stored sign-in without a session means the token could not be refreshed,
  // for example offline. That is not a sign-out.
  if (event !== 'SIGNED_OUT' && hasStoredSession) return false;
  if (!owner && !seenUserId && !hasAccountBookings(storage)) return false;
  clearAccountData(storage);
  return true;
}

function readPortfolios(storage: DeviceStorage): Record<string, unknown> {
  const saved: unknown = JSON.parse(storage.getItem(PORTFOLIOS_KEY) ?? '{}');
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    throw new Error('Existing portfolio data is invalid.');
  }
  return saved as Record<string, unknown>;
}

/**
 * The portfolio this account saved on this device for a Pro, or null. Every
 * read of a saved portfolio must go through here.
 */
export function readOwnPortfolio(
  storage: DeviceStorage,
  providerId: string,
  userId: string | null,
  ownProId?: string,
): PortfolioItem[] | null {
  if (!userId) return null;
  try {
    const entry = readPortfolios(storage)[providerId];
    // Saved before owners were recorded. Only the Pro's own account could add
    // to it, so only that account gets it back.
    if (Array.isArray(entry)) return ownProId === providerId ? entry as PortfolioItem[] : null;
    const saved = entry as { ownerId?: unknown; items?: unknown } | undefined;
    return saved?.ownerId === userId && Array.isArray(saved.items)
      ? saved.items as PortfolioItem[]
      : null;
  } catch {
    return null;
  }
}

export function saveOwnPortfolio(
  storage: DeviceStorage,
  providerId: string,
  userId: string,
  items: PortfolioItem[],
): void {
  storage.setItem(PORTFOLIOS_KEY, JSON.stringify({
    ...readPortfolios(storage),
    [providerId]: { ownerId: userId, items },
  }));
}
