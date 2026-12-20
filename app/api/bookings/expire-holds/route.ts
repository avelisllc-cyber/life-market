import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey } from '@/lib/stripe-config';
import { configuredBookingCronSecret } from '@/lib/booking-cron';
import { cleanupBookingHolds } from '@/lib/booking-holds';

export async function POST(request: NextRequest) {
  const expected = configuredBookingCronSecret();
  const supplied = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!expected || !supplied || Buffer.byteLength(expected) !== Buffer.byteLength(supplied) ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(supplied))) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 });
  }
  const service = getServiceClient();
  const key = configuredStripeKey();
  if (!service || !key) return NextResponse.json({ error: 'Hold cleanup is not configured.' }, { status: 503 });
  try {
    const result = await cleanupBookingHolds(service, new Stripe(key));
    return NextResponse.json(result, { status: result.failures ? 503 : 200 });
  } catch (error) {
    console.error('Could not process expired booking holds:', error);
    return NextResponse.json({ error: 'Could not process expired booking holds.' }, { status: 503 });
  }
}
