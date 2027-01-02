import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { configuredPayoutCronSecret } from '@/lib/booking-cron';
import { releaseDuePayouts } from '@/lib/payout-release';
import { configuredStripeKey } from '@/lib/stripe-config';
import { getServiceClient } from '@/lib/supabase/service';

export async function POST(request: NextRequest) {
  // A secret of its own. The Supabase service key is never accepted here.
  const expected = configuredPayoutCronSecret();
  const supplied = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!expected || !supplied || Buffer.byteLength(expected) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }

  // Test mode only until live payouts are deliberately enabled.
  const key = configuredStripeKey();
  if (!key?.startsWith('sk_test_')) {
    return NextResponse.json({ error: 'Payouts need a Stripe test key.' }, { status: 503 });
  }
  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Payout service is unavailable.' }, { status: 503 });
  }

  try {
    const results = await releaseDuePayouts(service, new Stripe(key));
    const count = (outcome: string) => results.filter((result) => result.outcome === outcome).length;
    const errors = count('error');
    return NextResponse.json(
      { ok: errors === 0, paid: count('paid'), skipped: count('skipped'), errors, results },
      { status: errors ? 503 : 200 },
    );
  } catch (error) {
    console.error('[payouts/release] failed:', error);
    return NextResponse.json({ error: 'Could not release payouts.' }, { status: 503 });
  }
}
