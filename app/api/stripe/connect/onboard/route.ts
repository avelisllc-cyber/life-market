import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import Stripe from 'stripe';
import { getServiceClient } from '@/lib/supabase/service';
import { configuredStripeKey } from '@/lib/stripe-config';

export async function POST(request: NextRequest) {
  const key = configuredStripeKey();
  const service = getServiceClient();
  if (!key || !service) {
    return NextResponse.json(
      { error: 'Stripe or Supabase is not configured.' },
      { status: 503 },
    );
  }

  // Resolve the caller: Bearer token first, then the Supabase session cookie.
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  let userId: string | null = null;
  if (token) {
    const { data, error } = await service.auth.getUser(token);
    if (!error && data.user) userId = data.user.id;
  }
  if (!userId) {
    const environment = {
      url: process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
      anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '',
    };
    if (!environment.url || !environment.anonKey) {
      return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
    }
    const cookieStore = await cookies();
    const authClient = createServerClient(environment.url, environment.anonKey, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: () => {
          // Read-only in this route.
        },
      },
    });
    const { data, error } = await authClient.auth.getUser();
    if (!error && data.user) userId = data.user.id;
  }
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }

  const admin = service;
  const { data: pro, error: proError } = await admin
    .from('pros')
    .select('id, user_id, stripe_account_id, charges_enabled, payouts_enabled, details_submitted, connect_status')
    .eq('user_id', userId)
    .maybeSingle();
  if (proError) {
    console.error('[stripe/onboard] pros lookup failed:', proError.message);
    return NextResponse.json({ error: 'Could not load provider account.' }, { status: 503 });
  }
  if (!pro) {
    return NextResponse.json(
      { error: 'No provider account found for this user.' },
      { status: 404 },
    );
  }

  const stripe = new Stripe(key);
  const baseUrl =
    process.env.NEXT_PUBLIC_SITE_URL ?? process.env.APP_URL ?? request.nextUrl.origin;

  try {
    let accountId = pro.stripe_account_id as string | null;

    if (!accountId) {
      const account = await stripe.accounts.create({
        type: 'express',
        country: 'US',
        capabilities: {
          transfers: { requested: true },
        },
        metadata: { pros_id: pro.id },
      });
      accountId = account.id;

      const { error: updateError } = await admin
        .from('pros')
        .update({ stripe_account_id: accountId })
        .eq('id', pro.id);
      if (updateError) {
        console.error('[stripe/onboard] could not store account id:', updateError.message);
        return NextResponse.json(
          { error: 'Could not store Stripe account.' },
          { status: 503 },
        );
      }
    } else if (!(pro.charges_enabled || pro.payouts_enabled || pro.details_submitted)) {
      try {
        const account = await stripe.accounts.retrieve(accountId);
        await admin
          .from('pros')
          .update({
            stripe_account_id: accountId,
            charges_enabled: Boolean(account.charges_enabled),
            payouts_enabled: Boolean(account.payouts_enabled),
            details_submitted: Boolean(account.details_submitted),
            connect_status:
              account.payouts_enabled && account.charges_enabled
                ? 'connected'
                : 'pending',
          })
          .eq('id', pro.id);
      } catch (error) {
        // Non-fatal: continue with the stored account id.
        console.error('[stripe/onboard] could not refresh account:', error);
      }
    }

    const { data: current } = await admin
      .from('pros')
      .select('charges_enabled, payouts_enabled, details_submitted, connect_status')
      .eq('id', pro.id)
      .maybeSingle();
    if (current?.connect_status === 'connected') {
      return NextResponse.json({
        ok: true,
        connected: true,
        accountId,
        message: 'Stripe account is already connected and verified.',
      });
    }

    const accountLink = await stripe.accountLinks.create({
      account: accountId,
      type: 'account_onboarding',
      refresh_url: `${baseUrl}/pro-dashboard?stripeconnect=refresh`,
      return_url: `${baseUrl}/pro-dashboard?stripeconnect=return`,
    });

    return NextResponse.json({ ok: true, url: accountLink.url, accountId });
  } catch (error) {
    const stripeError = error instanceof Stripe.errors.StripeError
      ? error
      : null;
    const detail = stripeError
      ? {
          code: stripeError.code,
          type: stripeError.type,
          message: stripeError.message,
          statusCode: stripeError.statusCode,
          requestId: stripeError.requestId,
        }
      : { message: error instanceof Error ? error.message : String(error) };
    // Log the full Stripe error (code/type/message/status/request id) server-side
    // so the exact Connect failure is visible in the dev/CI log.
    console.error('[stripe/onboard] failed:', JSON.stringify(detail));
    return NextResponse.json(
      {
        error: 'Could not start Stripe onboarding.',
        code: detail.code ?? 'onboard_failed',
        detail: detail.message,
        statusCode: detail.statusCode ?? null,
      },
      { status: 400 },
    );
  }
}