import { losAngelesToday } from '@/lib/lifemarket/availability';

// Cancellation and completion date rules, shared by the server and the screens.
//
// Customer, 24 hours or more before the start: full refund.
// Customer, less than 24 hours before the start: 25% of the total is kept.
// Pro: the customer always gets a full refund.
// Nobody can cancel once the appointment has started.
export const FREE_CANCEL_HOURS = 24;
export const LATE_CANCEL_FEE_RATE = 0.25;

// The start of each bookable time slot, Los Angeles time.
const SLOT_START_HOUR: Record<string, number> = { morning: 8, afternoon: 12, evening: 16 };

export function serviceDateReached(date: string | null | undefined, now = new Date()): boolean {
  return Boolean(date) && date!.slice(0, 10) <= losAngelesToday(now);
}

export function serviceStartsAt(date: string | null | undefined, slot: string | null | undefined): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(date ?? '');
  if (!match) return null;
  const hour = SLOT_START_HOUR[slot ?? ''] ?? SLOT_START_HOUR.morning;
  const clock = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles', hour: '2-digit', hourCycle: 'h23',
  });
  // Los Angeles is 7 hours behind UTC in summer and 8 in winter.
  for (const offset of [7, 8]) {
    const instant = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), hour + offset);
    if (Number(clock.format(instant)) === hour) return instant;
  }
  return null;
}

// The Pro keeps the same share of a cancellation fee as of the whole booking,
// so commission and customer fees are taken out of it.
export function proShareOfFeeCents(proPayoutCents: number, feeCents: number, totalCents: number): number {
  return totalCents > 0 ? Math.round((proPayoutCents * feeCents) / totalCents) : 0;
}

export type CancellationQuote = {
  late: boolean;
  feeCents: number;
  refundCents: number;
  proShareCents: number;
};

// Null means the booking can no longer be cancelled.
export function cancellationQuote(
  booking: {
    date: string | null | undefined;
    slot: string | null | undefined;
    totalAmount: number | string | null | undefined;
    proPayout: number | string | null | undefined;
  },
  byPro: boolean,
  now = Date.now(),
): CancellationQuote | null {
  const startsAt = serviceStartsAt(booking.date, booking.slot);
  const totalCents = Math.round(Number(booking.totalAmount) * 100);
  if (startsAt === null || now >= startsAt || !(totalCents > 0)) return null;
  const late = !byPro && startsAt - now < FREE_CANCEL_HOURS * 60 * 60 * 1000;
  const feeCents = late ? Math.round(totalCents * LATE_CANCEL_FEE_RATE) : 0;
  const proPayoutCents = Math.round(Number(booking.proPayout ?? 0) * 100);
  return {
    late,
    feeCents,
    refundCents: totalCents - feeCents,
    proShareCents: proShareOfFeeCents(proPayoutCents, feeCents, totalCents),
  };
}
