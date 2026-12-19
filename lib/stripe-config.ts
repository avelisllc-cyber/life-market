import 'server-only';

export function configuredStripeKey(): string | null {
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? '';
  if (!/^sk_(test|live)_[A-Za-z0-9]{20,}$/.test(key) ||
      /placeholder|your|replace|example|dummy|changeme|xxx/i.test(key) ||
      /^sk_(test|live)_\d+$/.test(key)) return null;
  return key;
}

export function configuredWebhookSecret(): string | null {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim() ?? '';
  if (!/^whsec_[A-Za-z0-9]{16,}$/.test(secret) ||
      /placeholder|your|replace|example/i.test(secret)) return null;
  return secret;
}
