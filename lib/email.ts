import 'server-only';

import { Resend } from 'resend';

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  // Resend sends only once per key within 24 hours.
  idempotencyKey?: string;
}

export interface EmailSendResult {
  ok: boolean;
  id?: string | null;
  error?: string;
}

function envApiKey(): string | undefined {
  const value = process.env.RESEND_API_KEY?.trim();
  if (!value || /your_|placeholder|example|replace/i.test(value)) return undefined;
  return value;
}

function envFrom(): string | undefined {
  const value = process.env.EMAIL_FROM?.trim();
  if (!value || /your_|placeholder|example|replace/i.test(value)) return undefined;
  return value;
}

export function isEmailConfigured(): boolean {
  return Boolean(envApiKey() && envFrom());
}

let resendClient: Resend | null = null;

function client(): Resend | null {
  const key = envApiKey();
  if (!key) return null;
  if (!resendClient) resendClient = new Resend(key);
  return resendClient;
}

export function fromAddress(): string | undefined {
  return envFrom();
}

/**
 * Send an email through Resend. When RESEND_API_KEY (or EMAIL_FROM) is
 * missing this logs a warning and skips sending instead of crashing.
 */
export async function sendEmail(message: EmailMessage): Promise<EmailSendResult> {
  if (!isEmailConfigured()) {
    console.warn(
      'Resend is not configured (RESEND_API_KEY/EMAIL_FROM missing). Skipping email to:',
      message.to,
    );
    return { ok: false, error: 'email_not_configured' };
  }
  const resend = client();
  if (!resend) return { ok: false, error: 'email_not_configured' };
  try {
    const { data, error } = await resend.emails.send({
      from: fromAddress()!,
      to: message.to,
      subject: message.subject,
      html: message.html,
      text: message.text,
    }, message.idempotencyKey ? { idempotencyKey: message.idempotencyKey } : undefined);
    if (error) {
      console.error('Resend send error:', message.to, error.message);
      return { ok: false, error: error.message };
    }
    return { ok: true, id: data?.id ?? null };
  } catch (error) {
    const messageText = error instanceof Error ? error.message : 'Unknown Resend error';
    console.error('Resend send failed:', message.to, messageText);
    return { ok: false, error: messageText };
  }
}
