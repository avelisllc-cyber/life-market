import { configuredBookingCronSecret, developmentHoldCleanupEnabled } from '@/lib/booking-cron';
import { configuredStripeKey, configuredWebhookSecret } from '@/lib/stripe-config';
import { getSupabaseEnvironment } from '@/lib/supabase/env';
import { getServiceClient } from '@/lib/supabase/service';

export function checkoutReadiness() {
  const key = configuredStripeKey();
  if (!key) {
    return {
      mode: 'preview' as const, paymentEnvironment: 'preview' as const, ready: true,
      warning: 'STRIPE_SECRET_KEY is missing or invalid. Preview bookings do not take payment.',
      missing: ['STRIPE_SECRET_KEY'],
    };
  }
  const missing: string[] = [];
  const environment = getSupabaseEnvironment();
  if (!environment) {
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()) missing.push('NEXT_PUBLIC_SUPABASE_URL');
    if (!process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim()) missing.push('NEXT_PUBLIC_SUPABASE_ANON_KEY');
    if (!missing.length) missing.push('NEXT_PUBLIC_SUPABASE_URL');
  }
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!serviceKey || /your_|placeholder|replace|example/i.test(serviceKey) ||
      (environment && !getServiceClient())) missing.push('SUPABASE_SERVICE_ROLE_KEY');
  if (!configuredWebhookSecret()) missing.push('STRIPE_WEBHOOK_SECRET');
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim() ?? '';
  if (!appUrl) {
    missing.push('NEXT_PUBLIC_APP_URL');
  } else if (process.env.NODE_ENV === 'production' && !appUrl.startsWith('https://')) {
    missing.push('NEXT_PUBLIC_APP_URL (must be https in production)');
  }
  const localCleanup = developmentHoldCleanupEnabled(key);
  if (!configuredBookingCronSecret() && !localCleanup) missing.push('BOOKING_CRON_SECRET');
  const paymentEnvironment = key.startsWith('sk_live_') ? 'live' as const : 'test' as const;
  if (missing.length) {
    return { mode: 'stripe' as const, paymentEnvironment, ready: false, missing,
      error: `Stripe checkout is unavailable. Missing or invalid: ${missing.join(', ')}.` };
  }
  return {
    mode: 'stripe' as const, paymentEnvironment, ready: true, missing: [],
    ...(localCleanup ? {
      warning: 'Development only: test-mode booking holds are cleaned up in this process. Restarting it can leave holds pending.',
    } : {}),
  };
}
