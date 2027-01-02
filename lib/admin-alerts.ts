import 'server-only';

import { createHash } from 'node:crypto';
import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';
import { sendEmail } from '@/lib/email';
import { getServiceClient } from '@/lib/supabase/service';

// ADMIN_ALERT_EMAIL, or else every account with the admin role.
async function alertRecipients(): Promise<string[]> {
  const configured = process.env.ADMIN_ALERT_EMAIL?.trim();
  if (configured) return [configured];
  const service = getServiceClient();
  if (!service) return [];
  const { data, error } = await service.from('profiles').select('email').eq('role', 'admin');
  if (error) console.error('[admin-alert] could not look up the admins:', error.message);
  return (data ?? []).flatMap((admin) => (admin.email ? [String(admin.email)] : []));
}

// Emails the admin about money that needs a person. Resend drops a repeat of the
// very same alert for a day, so webhook retries do not flood the inbox.
export async function sendAdminAlert(subject: string, lines: string[]): Promise<boolean> {
  const text = lines.join('\n');
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };
  const recipients = await alertRecipients();
  if (!recipients.length) {
    console.error('[admin-alert] not sent, set ADMIN_ALERT_EMAIL:', subject);
    return false;
  }
  let sent = true;
  for (const to of recipients) {
    const result = await sendEmail({
      to,
      subject: `[LifeCrew] ${subject}`,
      text,
      html: text.replace(/[&<>]/g, (character) => entities[character]).replace(/\n/g, '<br>'),
      idempotencyKey: `admin-alert-${createHash('sha256').update(`${to}\n${subject}\n${text}`).digest('hex')}`,
    });
    if (!result.ok) {
      console.error('[admin-alert] not sent:', subject, result.error);
      sent = false;
    }
  }
  return sent;
}

// The customer paid, but the booking was not confirmed. Nothing is refunded
// automatically: the admin decides what to do.
export async function reportUnconfirmedPayment(
  service: SupabaseClient, session: Stripe.Checkout.Session, reason: string,
): Promise<void> {
  if (session.payment_status !== 'paid') return;
  try {
    const bookingId = session.metadata?.booking_id?.trim();
    const bookingCode = session.metadata?.booking_code?.trim();
    let booking: { code: string; status: string; payment_status: string; stripe_checkout_session_id: string | null } | null = null;
    if (bookingId || bookingCode) {
      const query = service.from('bookings').select('code, status, payment_status, stripe_checkout_session_id');
      if (bookingId) query.eq('id', bookingId);
      else query.eq('code', bookingCode!);
      booking = (await query.maybeSingle()).data;
    }
    // This very payment was recorded before (and perhaps cancelled or refunded
    // since), so the booking is not lost.
    if (booking && booking.stripe_checkout_session_id === session.id &&
        ['paid', 'refunded'].includes(booking.payment_status)) return;

    const code = booking?.code ?? bookingCode ?? 'unknown';
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : session.payment_intent?.id;
    await sendAdminAlert(`Payment received but booking not confirmed: ${code}`, [
      'A customer paid, but the booking was not confirmed.',
      '',
      `Booking code: ${code}`,
      `Booking now: ${booking ? `${booking.status}, payment ${booking.payment_status}` : 'not found'}`,
      `Amount paid: $${((session.amount_total ?? 0) / 100).toFixed(2)}${session.livemode ? '' : ' (Stripe test mode)'}`,
      `Checkout session: ${session.id}`,
      `Payment intent: ${intent ?? 'unknown'}`,
      `Reason: ${reason}`,
      '',
      'Nothing was refunded automatically. Check the payment in Stripe, then fix the booking or refund the customer.',
      'If you already did this, ignore this email.',
    ]);
  } catch (error) {
    console.error('[admin-alert] could not report an unconfirmed payment:', session.id, error);
  }
}
