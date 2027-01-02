export function configuredBookingCronSecret(): string | null {
  const secret = process.env.BOOKING_CRON_SECRET?.trim();
  return secret && secret.length >= 32 && !/replace|placeholder|your_/i.test(secret) ? secret : null;
}

// Payouts move money, so their scheduled call has a separate secret.
export function configuredPayoutCronSecret(): string | null {
  const secret = process.env.PAYOUT_CRON_SECRET?.trim();
  if (!secret || secret.length < 32 || /replace|placeholder|your_/i.test(secret)) return null;
  return secret === process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ? null : secret;
}

export function developmentHoldCleanupEnabled(stripeKey: string): boolean {
  return process.env.NODE_ENV === 'development' && stripeKey.startsWith('sk_test_') &&
    !configuredBookingCronSecret();
}

const developmentTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleDevelopmentHoldCleanup(
  bookingId: string,
  expiresAt: string,
  cleanup: () => Promise<{ failures: number }>,
): void {
  if (developmentTimers.has(bookingId)) return;
  const deadline = Date.parse(expiresAt);
  if (!Number.isFinite(deadline)) throw new Error('Invalid booking hold expiry.');
  const schedule = (delay: number) => {
    const timer = setTimeout(() => {
      void cleanup().then((result) => {
        if (result.failures) schedule(125_000);
        else developmentTimers.delete(bookingId);
      }).catch((error: unknown) => {
        console.error('Development booking hold cleanup failed:', error);
        schedule(125_000);
      });
    }, delay);
    timer.unref();
    developmentTimers.set(bookingId, timer);
  };
  schedule(Math.max(0, deadline - Date.now() + 1000));
}
