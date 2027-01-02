export const SLOT_IDS = ['morning', 'afternoon', 'evening'] as const;
export type SlotId = (typeof SLOT_IDS)[number];

export interface BookedSlot {
  date: string;
  slot: string;
}

export interface BlockedDate {
  id?: string;
  date: string;
  // null blocks the whole day.
  slot: string | null;
}

export interface ProAvailability {
  booked: BookedSlot[];
  blocked: BlockedDate[];
  // 0 = Sunday ... 6 = Saturday.
  workingWeekdays: number[];
}

export const ALL_WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

export const EMPTY_AVAILABILITY: ProAvailability = {
  booked: [],
  blocked: [],
  workingWeekdays: ALL_WEEKDAYS,
};

export type SlotState = 'open' | 'booked' | 'blocked';
export type DayState = 'open' | 'full' | 'closed';

// Today's YYYY-MM-DD in Los Angeles, whatever time zone the device or server uses.
export function losAngelesToday(now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function weekdayOf(date: string): number {
  return new Date(`${date}T12:00:00`).getDay();
}

export function slotState(availability: ProAvailability, date: string, slot: string): SlotState {
  if (!availability.workingWeekdays.includes(weekdayOf(date))) return 'blocked';
  if (availability.blocked.some((item) => item.date === date && (item.slot === null || item.slot === slot))) {
    return 'blocked';
  }
  if (availability.booked.some((item) => item.date === date && item.slot === slot)) return 'booked';
  return 'open';
}

export function openSlotsFor(availability: ProAvailability, date: string): SlotId[] {
  return SLOT_IDS.filter((slot) => slotState(availability, date, slot) === 'open');
}

// closed = Pro does not work / blocked all day; full = every slot is taken or blocked.
export function dayState(availability: ProAvailability, date: string): DayState {
  if (openSlotsFor(availability, date).length > 0) return 'open';
  const states = SLOT_IDS.map((slot) => slotState(availability, date, slot));
  return states.includes('booked') ? 'full' : 'closed';
}

export function mergeBookedSlots(...lists: BookedSlot[][]): BookedSlot[] {
  const seen = new Set<string>();
  const merged: BookedSlot[] = [];
  for (const slot of lists.flat()) {
    const key = `${slot.date}|${slot.slot}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(slot);
  }
  return merged;
}
