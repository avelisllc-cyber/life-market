// Checklist ticks go to the database on their own. A tick waits on this device
// until the database has it, also after the app was closed.
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ChecklistItem } from '../lifeMarket';

// Kept after sign-out (see device-data.ts). Everything is filed by account.
const STORAGE_KEY = 'life-market-checklist-sync';
export const CHECKLIST_REJECTED_EVENT = 'life-market:checklist-rejected';

const PHASES = ['preChecklist', 'postChecklist'] as const;
export type ChecklistPhase = (typeof PHASES)[number];

export interface ChecklistBooking {
  id?: string;
  code: string;
  providerId?: string;
  preChecklist?: ChecklistItem[];
  postChecklist?: ChecklistItem[];
}

export interface ChecklistRejection {
  codes: string[];
  error: string;
}

// `marks` are the ticks still to be sent. `items` is this device's list, used
// when the database has no list for the booking yet.
interface PendingPhase {
  items: ChecklistItem[];
  marks: Record<string, boolean>;
}
type PendingBooking = Partial<Record<ChecklistPhase, PendingPhase>>;
type PendingAccount = Record<string, PendingBooking>;

interface Saved {
  // Accounts whose older ticks have already been queued.
  uploaded: string[];
  pending: Record<string, PendingAccount>;
}

// Ticks the database accepted while the app has been open. A booking list that
// was requested before that does not show them yet.
const accepted: Array<{
  sequence: number; userId: string; code: string;
  phase: ChecklistPhase; itemId: string; completed: boolean;
}> = [];
let sequence = 0;
// Each rejected booking is reported once, until it is ticked again.
const reported = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();

function readSaved(): Saved {
  try {
    const value = JSON.parse(window.localStorage.getItem(STORAGE_KEY) ?? '{}') as Partial<Saved>;
    return { uploaded: value.uploaded ?? [], pending: value.pending ?? {} };
  } catch {
    return { uploaded: [], pending: {} };
  }
}

function writeSaved(saved: Saved): void {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
}

// Demo bookings and bookings that exist only on this device have nowhere to go.
function isServerBooking(booking: ChecklistBooking): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(booking.id ?? '') &&
    !String(booking.providerId ?? '').startsWith('sample-');
}

// Puts the ticks on a list, adding any ticked item the list does not have.
function applyMarks(
  list: ChecklistItem[],
  marks: Record<string, boolean>,
  fallback: ChecklistItem[],
): ChecklistItem[] {
  const apply = (item: ChecklistItem) =>
    item.id in marks ? { ...item, completed: marks[item.id] } : item;
  const known = new Set(list.map((item) => item.id));
  return [...list, ...fallback.filter((item) => item.id in marks && !known.has(item.id))].map(apply);
}

function holds(list: unknown, marks: Record<string, boolean>): boolean {
  const items = Array.isArray(list) ? list as ChecklistItem[] : [];
  return Object.entries(marks).every(([id, completed]) =>
    items.some((item) => item.id === id && Boolean(item.completed) === completed));
}

export function recordChecklistMark(
  userId: string,
  booking: ChecklistBooking,
  phase: ChecklistPhase,
  itemId: string,
  completed: boolean,
): void {
  if (typeof window === 'undefined' || !isServerBooking(booking)) return;
  reported.delete(`${userId}:${booking.code}`);
  const saved = readSaved();
  const entry = ((saved.pending[userId] ??= {})[booking.code] ??= {});
  const pending = (entry[phase] ??= { items: [], marks: {} });
  pending.items = booking[phase] ?? [];
  pending.marks[itemId] = completed;
  writeSaved(saved);
}

/**
 * Ticks made before they were sent to the database exist only on this device.
 * This queues them once per account. It must run before anything replaces the
 * saved bookings with the database's copy.
 */
export function queueOldChecklistMarks(userId: string): void {
  if (typeof window === 'undefined') return;
  try {
    const saved = readSaved();
    if (saved.uploaded.includes(userId)) return;
    // Bookings left by another account are not this account's to send.
    const owner = window.localStorage.getItem('life-market-data-owner');
    if (!owner || owner === userId) {
      const bookings = JSON.parse(
        window.localStorage.getItem('life-market-bookings') ?? '[]') as ChecklistBooking[];
      for (const booking of bookings.filter(isServerBooking)) {
        for (const phase of PHASES) {
          const items = booking[phase] ?? [];
          for (const item of items.filter((candidate) => candidate.completed)) {
            const entry = ((saved.pending[userId] ??= {})[booking.code] ??= {});
            const pending = (entry[phase] ??= { items, marks: {} });
            pending.marks[item.id] ??= true;
          }
        }
      }
    }
    saved.uploaded.push(userId);
    writeSaved(saved);
  } catch {
    // Storage is blocked or damaged: there is nothing that can be read.
  }
}

/** Take this before asking for bookings, and pass it to withPendingChecklists. */
export function checklistSequence(): number {
  return sequence;
}

/**
 * Shows the ticks the database does not have yet on top of its bookings. With
 * `since`, also the ones it accepted after the bookings were asked for.
 */
export function withPendingChecklists<T extends ChecklistBooking>(
  userId: string | null,
  bookings: T[],
  since = Number.POSITIVE_INFINITY,
): T[] {
  if (!userId || typeof window === 'undefined') return bookings;
  const pending = readSaved().pending[userId] ?? {};
  return bookings.map((booking) => {
    let result = booking;
    for (const phase of PHASES) {
      const marks: Record<string, boolean> = {};
      for (const item of accepted) {
        if (item.sequence > since && item.userId === userId && item.code === booking.code &&
            item.phase === phase) marks[item.itemId] = item.completed;
      }
      const waiting = pending[booking.code]?.[phase];
      Object.assign(marks, waiting?.marks);
      if (Object.keys(marks).length === 0) continue;
      const items = waiting?.items ?? [];
      const list = booking[phase]?.length ? booking[phase] : items;
      result = { ...result, [phase]: applyMarks(list, marks, items) };
    }
    return result;
  });
}

// Returns why the database did not take the ticks, or null once it has them.
async function sendBooking(
  supabase: SupabaseClient,
  code: string,
  entry: PendingBooking,
): Promise<string | null> {
  const found = await supabase.from('bookings')
    .select('id, checklist_state').eq('code', code).maybeSingle();
  if (found.error) return found.error.message;
  if (!found.data) return 'Booking is not available to this account.';

  // Only the ticked items change, so the other person's ticks and the proof
  // stay as the database has them.
  const state = (found.data.checklist_state ?? {}) as Record<string, unknown>;
  const next = { ...state };
  let changed = false;
  for (const phase of PHASES) {
    const pending = entry[phase];
    if (!pending) continue;
    const stored = Array.isArray(state[phase]) ? state[phase] as ChecklistItem[] : [];
    next[phase] = applyMarks(stored.length ? stored : pending.items, pending.marks, pending.items);
    if (!holds(stored, pending.marks)) changed = true;
  }
  if (!changed) return null;

  const written = await supabase.from('bookings')
    .update({ checklist_state: next }).eq('id', found.data.id)
    .select('checklist_state').maybeSingle();
  if (written.error) return written.error.message;
  // A database rule can drop a change without reporting an error.
  const result = (written.data?.checklist_state ?? {}) as Record<string, unknown>;
  const kept = PHASES.every((phase) => !entry[phase] || holds(result[phase], entry[phase].marks));
  return written.data && kept ? null : 'The database did not save the change.';
}

// Removes what was sent. A tick changed again in the meantime stays.
function markAccepted(userId: string, code: string, sent: PendingBooking): void {
  const saved = readSaved();
  const entry = saved.pending[userId]?.[code];
  if (!entry) return;
  for (const phase of PHASES) {
    for (const [itemId, completed] of Object.entries(sent[phase]?.marks ?? {})) {
      accepted.push({ sequence: ++sequence, userId, code, phase, itemId, completed });
      if (entry[phase]?.marks[itemId] === completed) delete entry[phase].marks[itemId];
    }
    if (entry[phase] && Object.keys(entry[phase].marks).length === 0) delete entry[phase];
  }
  if (Object.keys(entry).length === 0) delete saved.pending[userId][code];
  writeSaved(saved);
}

async function flush(supabase: SupabaseClient, userId: string): Promise<ChecklistRejection | null> {
  if (typeof window === 'undefined') return null;
  const failed: string[] = [];
  const news: string[] = [];
  let error = '';
  for (const [code, entry] of Object.entries(readSaved().pending[userId] ?? {})) {
    let problem: string | null;
    try {
      problem = await sendBooking(supabase, code, entry);
      if (!problem) markAccepted(userId, code, entry);
    } catch (thrown) {
      problem = thrown instanceof Error ? thrown.message : String(thrown);
    }
    const key = `${userId}:${code}`;
    if (!problem) {
      reported.delete(key);
      continue;
    }
    failed.push(code);
    error = problem;
    console.error(`Could not save checklist ticks for ${code}:`, problem);
    if (!reported.has(key)) news.push(code);
    reported.add(key);
  }
  if (news.length > 0) {
    window.dispatchEvent(new CustomEvent<ChecklistRejection>(CHECKLIST_REJECTED_EVENT, {
      detail: { codes: news, error },
    }));
  }
  return failed.length > 0 ? { codes: failed, error } : null;
}

/** Sends every waiting tick of this account, one run at a time. */
export function flushPendingChecklists(
  supabase: SupabaseClient,
  userId: string,
): Promise<ChecklistRejection | null> {
  const run = queue.then(() => flush(supabase, userId));
  queue = run.catch(() => null);
  return run;
}
