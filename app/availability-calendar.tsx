'use client';

import { useState } from 'react';
import { useLanguage } from './language-provider';
import {
  SLOT_IDS,
  dayState,
  openSlotsFor,
  slotState,
  type ProAvailability,
} from '@/lib/lifemarket/availability';

const SLOT_LABELS: Record<string, { label: string; range: string }> = {
  morning: { label: 'Morning', range: '8:00 AM–11:00 AM' },
  afternoon: { label: 'Afternoon', range: '12:00 PM–3:00 PM' },
  evening: { label: 'Evening', range: '4:00 PM–7:00 PM' },
};

function keyOf(year: number, month: number, day: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export default function AvailabilityCalendar({
  availability,
  minDate,
  maxDate,
  date,
  slot,
  onChange,
  tone = 'emerald',
  label,
}: {
  availability: ProAvailability;
  minDate: string;
  maxDate: string;
  date: string;
  slot: string;
  onChange: (date: string, slot: string) => void;
  tone?: 'emerald' | 'sky';
  label: string;
}) {
  const { t, known, locale } = useLanguage();
  const weekdays = Array.from({ length: 7 }, (_, day) =>
    new Date(2023, 0, day + 1).toLocaleDateString(locale, { weekday: 'short' })
  );
  const anchor = new Date(`${date || minDate}T12:00:00`);
  const [view, setView] = useState({ year: anchor.getFullYear(), month: anchor.getMonth() });
  const first = new Date(view.year, view.month, 1);
  const daysInMonth = new Date(view.year, view.month + 1, 0).getDate();
  const cells: Array<number | null> = [
    ...Array.from({ length: first.getDay() }, () => null),
    ...Array.from({ length: daysInMonth }, (_, index) => index + 1),
  ];
  const minParts = minDate.split('-').map(Number);
  const maxParts = maxDate.split('-').map(Number);
  const canGoBack = view.year * 12 + view.month > minParts[0] * 12 + (minParts[1] - 1);
  const canGoForward = view.year * 12 + view.month < maxParts[0] * 12 + (maxParts[1] - 1);
  const selected = tone === 'emerald'
    ? 'border-emerald-600 bg-emerald-600 text-white'
    : 'border-sky-500 bg-sky-500 text-white';
  const selectedSlot = tone === 'emerald' ? 'border-emerald-500 bg-emerald-50' : 'border-sky-500 bg-sky-50';

  function shiftMonth(delta: number) {
    const next = new Date(view.year, view.month + delta, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
  }

  function pickDate(dateKeyValue: string) {
    const open = openSlotsFor(availability, dateKeyValue);
    const nextSlot = open.find((item) => item === slot) ?? open[0] ?? '';
    onChange(dateKeyValue, nextSlot);
  }

  return (
    <div>
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={() => shiftMonth(-1)}
          disabled={!canGoBack}
          aria-label={t('Previous month')}
          className="rounded-lg border px-2.5 py-1 text-sm font-bold disabled:opacity-30"
        >
          ‹
        </button>
        <p className="text-sm font-bold text-slate-900" aria-live="polite">
          {first.toLocaleDateString(locale, { month: 'long', year: 'numeric' })}
        </p>
        <button
          type="button"
          onClick={() => shiftMonth(1)}
          disabled={!canGoForward}
          aria-label={t('Next month')}
          className="rounded-lg border px-2.5 py-1 text-sm font-bold disabled:opacity-30"
        >
          ›
        </button>
      </div>
      <div role="grid" aria-label={label} className="mt-2 grid grid-cols-7 gap-1 text-center">
        {weekdays.map((header, index) => (
          <span key={index} className="py-1 text-[11px] font-bold uppercase text-slate-400">{header}</span>
        ))}
        {cells.map((day, index) => {
          if (day === null) return <span key={`pad-${index}`} />;
          const key = keyOf(view.year, view.month, day);
          const inWindow = key >= minDate && key <= maxDate;
          const state = inWindow ? dayState(availability, key) : 'closed';
          const disabled = !inWindow || state !== 'open';
          const isSelected = key === date;
          return (
            <button
              key={key}
              type="button"
              disabled={disabled}
              onClick={() => pickDate(key)}
              aria-pressed={isSelected}
              aria-label={`${key} ${t(!inWindow ? 'outside booking window' : state === 'full' ? 'fully booked' : state === 'closed' ? 'unavailable' : 'available')}`}
              className={`rounded-lg border px-1 py-1.5 text-xs transition-colors ${
                isSelected
                  ? selected
                  : disabled
                    ? state === 'full' && inWindow
                      ? 'cursor-not-allowed border-rose-100 bg-rose-50 text-rose-400 line-through'
                      : 'cursor-not-allowed border-transparent bg-slate-50 text-slate-300'
                    : 'border-slate-200 bg-white text-slate-800 hover:border-emerald-300'
              }`}
            >
              <span className="block font-bold">{day}</span>
              {inWindow && state === 'full' && <span className="block text-[11px] font-semibold">{t('Full')}</span>}
              {inWindow && state === 'closed' && <span className="block text-[11px]">{t('Off')}</span>}
            </button>
          );
        })}
      </div>
      <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-500">
        <span>{t('White: open')}</span>
        <span className="text-rose-500">{t('Red: fully booked')}</span>
        <span>{t('Gray: unavailable / outside window')}</span>
      </p>
      {date && (
        <div className="mt-3 grid gap-2 sm:grid-cols-3" role="group" aria-label={`${label} time slots`}>
          {SLOT_IDS.map((slotId) => {
            const state = slotState(availability, date, slotId);
            const info = SLOT_LABELS[slotId];
            return (
              <button
                key={slotId}
                type="button"
                disabled={state !== 'open'}
                onClick={() => onChange(date, slotId)}
                aria-pressed={slot === slotId}
                className={`rounded-xl border p-3 text-left ${
                  state !== 'open'
                    ? 'cursor-not-allowed border-slate-100 bg-slate-50 text-slate-400'
                    : slot === slotId
                      ? selectedSlot
                      : 'border-slate-200'
                }`}
              >
                <span className="block text-sm font-bold">{known(info.label)}</span>
                <span className="text-xs">
                  {state === 'booked' ? t('Booked') : state === 'blocked' ? t('Unavailable') : info.range}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
