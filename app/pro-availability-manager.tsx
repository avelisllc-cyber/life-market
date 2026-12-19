'use client';

import { useCallback, useEffect, useState } from 'react';
import { useLanguage } from './language-provider';
import {
  loadProAvailability,
  removeProBlockedDate,
  saveProBlockedDate,
  saveProWorkingWeekdays,
} from '@/lib/dataService';
import {
  ALL_WEEKDAYS,
  EMPTY_AVAILABILITY,
  type BlockedDate,
  type ProAvailability,
} from '@/lib/lifemarket/availability';

const SLOT_OPTIONS = [
  { id: '', label: 'All day' },
  { id: 'morning', label: 'Morning' },
  { id: 'afternoon', label: 'Afternoon' },
  { id: 'evening', label: 'Evening' },
];

function formatBlocked(item: BlockedDate, locale: string, known: (text: string) => string): string {
  const date = new Date(`${item.date}T12:00:00`).toLocaleDateString(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const slot = SLOT_OPTIONS.find((option) => option.id === (item.slot ?? ''))?.label ?? item.slot;
  return `${date} · ${known(slot ?? '')}`;
}

export default function ProAvailabilityManager({
  proId,
  minDate,
  maxDate,
}: {
  proId: string;
  minDate: string;
  maxDate: string;
}) {
  const { t, known, locale } = useLanguage();
  const weekdays = Array.from({ length: 7 }, (_, day) =>
    new Date(2023, 0, day + 1).toLocaleDateString(locale, { weekday: 'short' })
  );
  const [loaded, setLoaded] = useState<{ proId: string; data: ProAvailability } | null>(null);
  const [tick, setTick] = useState(0);
  const [date, setDate] = useState(minDate);
  const [slot, setSlot] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void loadProAvailability(proId, minDate, maxDate)
      .catch(() => EMPTY_AVAILABILITY)
      .then((data) => {
        if (!cancelled) setLoaded({ proId, data });
      });
    return () => {
      cancelled = true;
    };
  }, [proId, minDate, maxDate, tick]);

  const refresh = useCallback(() => setTick((value) => value + 1), []);
  const availability = loaded?.proId === proId ? loaded.data : null;

  async function run(action: () => Promise<{ ok: boolean; error?: string }>) {
    setSaving(true);
    setMessage('');
    const result = await action();
    setSaving(false);
    if (!result.ok) setMessage(result.error ?? 'Could not save availability.');
    refresh();
  }

  function toggleWeekday(day: number) {
    if (!availability) return;
    const current = availability.workingWeekdays;
    const next = current.includes(day)
      ? current.filter((item) => item !== day)
      : [...current, day].sort();
    if (next.length === 0) {
      setMessage('Keep at least one working day, or block specific dates instead.');
      return;
    }
    void run(() => saveProWorkingWeekdays(proId, next));
  }

  function blockDate() {
    if (!date || date < minDate || date > maxDate) {
      setMessage('Choose a date within the booking window.');
      return;
    }
    void run(() => saveProBlockedDate(proId, date, slot || null));
  }

  const blocked = [...(availability?.blocked ?? [])].sort((a, b) => a.date.localeCompare(b.date));

  return (
    <section className="rounded-2xl border border-violet-200 bg-white p-5" aria-label={t('Availability')}>
      <h2 className="text-lg font-extrabold text-slate-900">{t('Availability')}</h2>
      <p className="mt-1 text-xs text-slate-500">
        {t('Customers see these days as unavailable when booking.')}
      </p>

      <p className="mt-4 text-xs font-bold text-slate-600">{t('Working days')}</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {weekdays.map((label, day) => {
          const working = (availability?.workingWeekdays ?? ALL_WEEKDAYS).includes(day);
          return (
            <button
              key={day}
              type="button"
              disabled={!availability || saving}
              onClick={() => toggleWeekday(day)}
              aria-pressed={working}
              className={`rounded-lg border px-2.5 py-1 text-xs font-bold ${
                working
                  ? 'border-violet-600 bg-violet-600 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-400'
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>

      <p className="mt-4 text-xs font-bold text-slate-600">{t('Block a date')}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="date"
          value={date}
          min={minDate}
          max={maxDate}
          onChange={(event) => setDate(event.target.value)}
          aria-label={t('Date to block')}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
        />
        <select
          value={slot}
          onChange={(event) => setSlot(event.target.value)}
          aria-label={t('Time to block')}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-xs"
        >
          {SLOT_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>{known(option.label)}</option>
          ))}
        </select>
        <button
          type="button"
          onClick={blockDate}
          disabled={saving || !availability}
          className="rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50"
        >
          {t('Block')}
        </button>
      </div>

      {message && <p role="status" className="mt-2 text-xs font-semibold text-amber-700">{known(message)}</p>}

      <ul className="mt-3 space-y-1.5">
        {blocked.map((item) => (
          <li
            key={item.id ?? `${item.date}-${item.slot ?? 'all'}`}
            className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-xs"
          >
            <span>{formatBlocked(item, locale, known)}</span>
            <button
              type="button"
              disabled={saving}
              onClick={() => void run(() => removeProBlockedDate(proId, item))}
              className="font-bold text-rose-600"
            >
              {t('Remove')}
            </button>
          </li>
        ))}
        {availability && blocked.length === 0 && (
          <li className="text-xs text-slate-500">{t('No blocked dates.')}</li>
        )}
      </ul>
    </section>
  );
}
