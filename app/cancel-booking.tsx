'use client';

import { useState } from 'react';
import { cancellationQuote, type CancellationQuote } from '@/lib/lifemarket/cancellation';
import { getSupabaseClient, isSupabaseConfigured } from '@/lib/supabase/client';
import { useLanguage } from './language-provider';

export type CancellationResult = {
  cancelledBy?: string;
  feeCents: number;
  refundCents: number;
  // False when the booking was cancelled but the refund still has to be retried.
  refunded: boolean;
};

type CancellableBooking = {
  id?: string;
  status: string;
  paymentStatus?: string;
  date: string;
  timeSlot: string;
  acceptedDate?: string;
  acceptedTimeSlot?: string;
  totalAmount: number;
  proPayout?: number;
  proCompletedAt?: string;
  customerCompletedAt?: string;
  cancelledBy?: string;
  cancellationFee?: number;
  refundedAmount?: number;
};

const cents = (value: number | undefined) => Math.round((value ?? 0) * 100);

export default function CancelBooking({ booking, role, onCancelled }: {
  booking: CancellableBooking;
  role: 'customer' | 'pro';
  onCancelled: (result: CancellationResult) => void;
}) {
  const { t, known, locale } = useLanguage();
  // quote is null when nothing was charged.
  const [confirm, setConfirm] = useState<{ quote: CancellationQuote | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const money = (amount: number) =>
    new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' }).format(amount / 100);

  if (!isSupabaseConfigured || !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(booking.id ?? '')) return null;

  const cancelled = booking.status === 'Cancelled';
  const open = (booking.status === 'Confirmed' || booking.status === 'Pending Pro Confirmation') &&
    !booking.proCompletedAt && !booking.customerCompletedAt;
  const paid = booking.paymentStatus === 'paid';
  const unpaid = role === 'customer' &&
    (booking.paymentStatus === 'pending' || booking.paymentStatus === 'test_completed');
  const fee = cents(booking.cancellationFee);
  const refunded = cents(booking.refundedAmount);
  const refundPending = cancelled && paid && Boolean(booking.cancelledBy) &&
    refunded < cents(booking.totalAmount) - fee;

  async function send(expectedRefundCents?: number) {
    setBusy(true);
    setMessage('');
    try {
      const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
      if (!token) {
        setMessage(t('Sign in required to cancel.'));
        return;
      }
      const response = await fetch('/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ bookingId: booking.id, role, expectedRefundCents }),
      });
      const body = await response.json().catch(() => ({}));
      if (body.code === 'QUOTE_CHANGED' && confirm?.quote) {
        setConfirm({
          quote: {
            ...confirm.quote,
            late: body.feeCents > 0,
            feeCents: body.feeCents,
            refundCents: body.refundCents,
          },
        });
      } else {
        setConfirm(null);
      }
      if (!response.ok) setMessage(known(body.error ?? 'Could not cancel the booking.'));
      if (response.ok || body.cancelled) {
        onCancelled({
          cancelledBy: body.cancelledBy,
          feeCents: body.feeCents ?? 0,
          refundCents: body.refundCents ?? 0,
          refunded: response.ok,
        });
      }
    } catch {
      setMessage(t('Could not cancel the booking.'));
    } finally {
      setBusy(false);
    }
  }

  function ask() {
    setMessage('');
    if (!paid) {
      setConfirm({ quote: null });
      return;
    }
    const quote = cancellationQuote({
      date: booking.acceptedDate || booking.date,
      slot: booking.acceptedTimeSlot || booking.timeSlot,
      totalAmount: booking.totalAmount,
      proPayout: booking.proPayout,
    }, role === 'pro');
    if (quote) setConfirm({ quote });
    else setMessage(t('The appointment has started. To report a problem, open a dispute.'));
  }

  const canCancel = open && (paid || unpaid);
  if (!canCancel && !cancelled && !message) return null;
  if (cancelled && !refundPending && !refunded && !fee && !message) return null;

  const quote = confirm?.quote;
  return (
    <div className="mt-3 text-xs text-slate-700">
      {cancelled && (refunded > 0 || fee > 0) && (
        <p className="rounded-lg bg-slate-50 p-2">
          {t('Refunded: {amount}', { amount: money(refunded) })}
          {fee > 0 && <> · {t('Cancellation fee: {amount}', { amount: money(fee) })}</>}
        </p>
      )}
      {refundPending && (
        <div className="mt-2 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="font-semibold text-amber-950">{t('The refund has not gone through yet.')}</p>
          <button
            type="button"
            disabled={busy}
            onClick={() => send()}
            className="mt-2 w-full rounded-lg bg-amber-600 py-2 font-bold text-white disabled:opacity-50"
          >
            {t('Retry refund')}
          </button>
        </div>
      )}
      {canCancel && !confirm && (
        <button
          type="button"
          onClick={ask}
          className="w-full rounded-lg border border-rose-200 bg-white py-2 font-bold text-rose-700 hover:bg-rose-50"
        >
          {t('Cancel booking')}
        </button>
      )}
      {canCancel && confirm && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
          <p className="text-sm font-bold text-rose-950">{t('Cancel this booking?')}</p>
          <p className="mt-1">
            {!quote
              ? t('Nothing has been charged.')
              : role === 'pro'
                ? t('The customer gets a full refund of {refund}. This cancellation counts on your Pro record.', { refund: money(quote.refundCents) })
                : quote.late
                  ? t('Less than 24 hours before the start: {fee} is kept and {refund} is refunded.', { fee: money(quote.feeCents), refund: money(quote.refundCents) })
                  : t('Full refund: {refund}. No fee.', { refund: money(quote.refundCents) })}
          </p>
          <div className="mt-2 grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirm(null)}
              className="rounded-lg border border-slate-200 bg-white py-2 font-bold"
            >
              {t('Keep booking')}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => send(quote?.refundCents)}
              className="rounded-lg bg-rose-600 py-2 font-bold text-white disabled:opacity-50"
            >
              {busy ? t('Cancelling…') : t('Confirm cancellation')}
            </button>
          </div>
        </div>
      )}
      {message && <p role="alert" className="mt-2 font-semibold text-rose-700">{message}</p>}
    </div>
  );
}
