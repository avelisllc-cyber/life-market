import { NextRequest, NextResponse } from 'next/server';
import Stripe from 'stripe';
import { reconcileCheckoutSession } from '@/lib/checkout-reconciliation';
import { configuredStripeKey } from '@/lib/stripe-config';
import { getServiceClient } from '@/lib/supabase/service';

export async function POST(request: NextRequest) {
  const key = configuredStripeKey();
  const service = getServiceClient();
  if (!key || !service) return NextResponse.json({ error: 'Payment verification is unavailable.' }, { status: 503 });

  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return NextResponse.json({ error: 'Sign in to verify your payment.' }, { status: 401 });
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) return NextResponse.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid payment verification request.' }, { status: 400 });
  }
  const sessionId = body && typeof body === 'object' && 'sessionId' in body ? body.sessionId : null;
  if (typeof sessionId !== 'string' || !/^cs_(test|live)_[A-Za-z0-9_]{1,250}$/.test(sessionId)) {
    return NextResponse.json({ error: 'Invalid checkout session ID.' }, { status: 400 });
  }
  let session: Stripe.Checkout.Session;
  try {
    session = await new Stripe(key).checkout.sessions.retrieve(sessionId);
  } catch (error) {
    console.error('Could not retrieve checkout for payment verification:', sessionId,
      error instanceof Error ? error.message : 'Unknown Stripe error');
    return NextResponse.json({ error: 'Could not verify payment with Stripe. Please retry.' }, { status: 502 });
  }
  if (session.id !== sessionId || session.livemode !== key.startsWith('sk_live_')) {
    console.error('Stripe checkout environment or session mismatch:', sessionId);
    return NextResponse.json({ error: 'Checkout session does not match.' }, { status: 409 });
  }
  const result = await reconcileCheckoutSession(service, session, auth.user.id);
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status });
  return NextResponse.json({ status: result.status }, { status: result.status === 'paid' ? 200 : 202 });
}
