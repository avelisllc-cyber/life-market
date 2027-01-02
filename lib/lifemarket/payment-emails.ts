import 'server-only';

import type { TranslationKey } from '@/lib/lifemarket/translations';
import { sendEmail } from '@/lib/email';
import { translate } from '@/lib/lifemarket/translations';

type ServiceClient = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  from: (table: string) => any;
  auth?: {
    admin?: {
      getUserById: (id: string) => Promise<{ data?: { user?: { email?: string | null } | null }; error?: unknown }>;
    };
  };
};

function t(key: TranslationKey, values: Record<string, string | number>): string {
  return translate('en', key, values);
}

// Names and addresses are typed by users: one line each, and no web links.
function userText(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback;
  const text = value.replace(/(?:https?:\/\/|www\.)\S*/gi, '').replace(/[\s\p{Cc}]+/gu, ' ').trim();
  return text || fallback;
}

// The whole body is escaped, so nothing a user typed can become markup.
function emailHtml(body: string): string {
  const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return body.replace(/[&<>"']/g, (character) => entities[character]).replace(/\n/g, '<br>');
}

function money(amount: unknown): string {
  const n = Number(amount);
  return Number.isFinite(n) ? n.toFixed(2) : '0.00';
}

export async function sendPaymentConfirmationEmails(
  service: ServiceClient,
  bookingId: string,
): Promise<void> {
  if (!bookingId) {
    console.warn('[payment-emails] Missing bookingId, skipping.');
    return;
  }

  const { data: booking, error } = await service
    .from('bookings')
    .select('id, code, customer_email, customer_name, customer_address, customer_city, customer_zip, provider_id, provider_name, category, total_amount, service_date, payment_receipt_sent_at')
    .eq('id', bookingId)
    .maybeSingle();

  if (error) {
    console.error('[payment-emails] Booking lookup failed:', bookingId, error);
    return;
  }
  if (!booking) {
    console.warn('[payment-emails] Booking not found:', bookingId);
    return;
  }
  if (booking.payment_receipt_sent_at) {
    return;
  }

  const customerEmail =
    typeof booking.customer_email === 'string' && booking.customer_email.trim()
      ? booking.customer_email.trim()
      : null;
  const customerName = userText(booking.customer_name, 'Customer');
  const providerName = userText(booking.provider_name, 'Professional');
  const category = userText(booking.category, '');
  const serviceDate = typeof booking.service_date === 'string' ? booking.service_date : '';
  const total = money(booking.total_amount);
  const code = String(booking.code ?? booking.id);

  const customerBody = t(
    'Hello {customerName},\n\nYour payment for LifeCrew booking {bookingCode} has been confirmed.\n\nService: {service}\nService date: {serviceDate}\nTotal charged: {totalAmount}\nService address: {customerAddress}, {customerCity}, {customerZip}\n\nSave this email as your payment receipt. This booking was paid through Stripe Checkout. Pro payouts are handled separately under your booking terms and are not automatic transfers.\n\nAll communication and payments stay inside LifeCrew. For questions about this booking, contact support@avelisllc.com or use in-app messages.\n\n— LifeCrew, operated by Avelis LLC',
    {
      customerName,
      bookingCode: code,
      service: category,
      serviceDate,
      totalAmount: total,
      customerAddress: userText(booking.customer_address, '—'),
      customerCity: userText(booking.customer_city, '—'),
      customerZip: userText(booking.customer_zip, '—'),
    },
  );

  const customerResult = customerEmail
    ? await sendEmail({
        to: customerEmail,
        subject: t('Payment Confirmation', {}),
        html: emailHtml(customerBody),
        text: customerBody,
      })
    : { ok: false, error: 'no_customer_email' };

  if (!customerResult.ok) {
    console.error('[payment-emails] Customer email failed:', bookingId, customerResult);
  }

  // Resolve pro email via Supabase Auth Admin API (service role).
  let proEmail: string | null = null;
  try {
    const providerId = typeof booking.provider_id === 'string' ? booking.provider_id : '';
    if (providerId) {
      const { data: proRow, error: proError } = await service
        .from('pros')
        .select('user_id')
        .eq('id', providerId)
        .maybeSingle();

      if (proError) {
        console.error('[payment-emails] Pro lookup failed:', providerId, proError);
      }

      const userId = proRow && typeof proRow.user_id === 'string' ? proRow.user_id : null;
      if (userId && service.auth?.admin?.getUserById) {
        const { data: authData, error: authError } = await service.auth.admin.getUserById(userId);
        if (authError) {
          console.error('[payment-emails] Auth user lookup failed:', bookingId, authError);
        }
        const email = authData?.user?.email;
        proEmail = typeof email === 'string' && email.trim() ? email.trim() : null;
      }
    }
  } catch (err) {
    console.error('[payment-emails] Pro email resolution error:', err);
    proEmail = null;
  }

  const proBody = t(
    'Hello {providerName},\n\nThe customer has paid for LifeCrew booking {bookingCode}.\n\nService: {service}\nService date: {serviceDate}\nCustomer: {customerName}\nTotal: {totalAmount}\n\nThe booking is confirmed. Coordinate timing and service details through LifeCrew messages. Keep all communication and payment inside LifeCrew to protect your coverage.\n\nPayouts are handled separately under your booking terms and are not automatic transfers.\n\n— LifeCrew, operated by Avelis LLC',
    {
      providerName,
      bookingCode: code,
      service: category,
      serviceDate,
      customerName,
      totalAmount: total,
    },
  );

  const proResult = proEmail
    ? await sendEmail({
        to: proEmail,
        subject: t('Payment received — LifeCrew booking {bookingCode}', { bookingCode: code }),
        html: emailHtml(proBody),
        text: proBody,
      })
    : { ok: false, error: 'no_pro_email' };

  if (!proResult.ok && proResult.error !== 'no_pro_email') {
    console.error('[payment-emails] Pro email failed:', bookingId, proResult);
  }

  if (customerResult.ok || proResult.ok) {
    const { error: updateError } = await service
      .from('bookings')
      .update({ payment_receipt_sent_at: new Date().toISOString() })
      .eq('id', bookingId)
      .select('id')
      .maybeSingle();

    if (updateError) {
      console.error('[payment-emails] Failed to mark payment_receipt_sent_at:', bookingId, updateError);
    }
  }
}
