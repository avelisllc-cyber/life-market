'use client';

import { useSyncExternalStore } from 'react';
import { countActiveBookings } from '@/lib/dataService';

// The header and the bottom navigation show the same number, so they share one
// value, one set of event listeners and one request.
const EVENTS = ['life-market:bookings-change', 'life-market:auth-change'];
const listeners = new Set<() => void>();
let count = 0;
let stale = false;
let refreshing = false;

async function refresh() {
  stale = true;
  if (refreshing) return;
  refreshing = true;
  // Events that arrive during a request lead to one more request, not one each.
  while (stale) {
    stale = false;
    const next = await countActiveBookings().catch(() => count);
    if (next === count) continue;
    count = next;
    listeners.forEach((listener) => listener());
  }
  refreshing = false;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    EVENTS.forEach((event) => window.addEventListener(event, refresh));
    void refresh();
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) EVENTS.forEach((event) => window.removeEventListener(event, refresh));
  };
}

export function useActiveBookingCount(): number {
  return useSyncExternalStore(subscribe, () => count, () => 0);
}
