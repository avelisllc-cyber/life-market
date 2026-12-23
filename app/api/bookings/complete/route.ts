import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getServiceClient } from '@/lib/supabase/service';
import { getSupabaseEnvironment } from '@/lib/supabase/env';

type BookingRow = {
  id: string;
  code: string;
  customer_id: string;
  provider_id: string;
  customer_name: string | null;
  provider_name: string | null;
  status: string;
  payment_status: string;
  pro_completed_at: string | null;
  customer_completed_at: string | null;
  marked_done_at: string | null;
  auto_completed: boolean | null;
  customer_rating: number | null;
  customer_review: string | null;
  total_amount: number | null;
  platform_fee: number | null;
  pro_payout: number | null;
  completed_at: string | null;
};

export async function POST(request: NextRequest) {
  const service = getServiceClient();
  if (!service) {
    return NextResponse.json({ error: 'Booking service is unavailable.' }, { status: 503 });
  }

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid body');
    body = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const bookingId = typeof body.bookingId === 'string' ? body.bookingId : '';
  const role = typeof body.role === 'string' ? body.role : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) {
    return NextResponse.json({ error: 'Invalid booking ID.' }, { status: 400 });
  }
  if (role !== 'pro' && role !== 'customer') {
    return NextResponse.json({ error: 'Invalid role.' }, { status: 400 });
  }

  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];

  // Resolve the caller: Bearer token first, then the Supabase session cookie
  // (proxy.ts maintains that session). Returns null when unauthenticated.
  const resolveUserId = async (): Promise<string | null> => {
    if (token) {
      const { data, error } = await service.auth.getUser(token);
      if (!error && data.user) return data.user.id;
    }
    // Cookie/session fallback.
    const environment = getSupabaseEnvironment();
    if (!environment) return null;
    const cookieStore = await cookies();
    const authClient = createServerClient(environment.url, environment.anonKey, {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: () => {
          // Read-only in this route; nothing needs to be written.
        },
      },
    });
    const { data, error } = await authClient.auth.getUser();
    if (!error && data.user) return data.user.id;
    return null;
  };

  const userId = await resolveUserId();
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }

  const { data: booking, error: bookingError } = await service
    .from('bookings')
    .select('id, code, customer_id, provider_id, customer_name, provider_name, status, payment_status, pro_completed_at, customer_completed_at, marked_done_at, auto_completed, customer_rating, customer_review, total_amount, platform_fee, pro_payout, completed_at')
    .eq('id', bookingId)
    .maybeSingle();
  if (bookingError || !booking) {
    return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
  }
  const b = booking as BookingRow;

  // Resolve caller role against the booking.
  const { data: proRow } = await service
    .from('pros')
    .select('id, user_id')
    .eq('id', b.provider_id)
    .maybeSingle();
  const isPro = Boolean(proRow && proRow.user_id === userId);
  const isCustomer = b.customer_id === userId;

  if (role === 'pro') {
    // Pros may only mark their own completion; they CANNOT submit ratings/reviews.
    if (!isPro) {
      return NextResponse.json({ error: 'Only the assigned Pro can confirm job completion.' }, { status: 403 });
    }
    if (b.payment_status !== 'paid' || b.status !== 'confirmed') {
      return NextResponse.json({ error: 'Job completion requires a paid, confirmed booking.' }, { status: 409 });
    }
    const now = new Date().toISOString();
    const bothConfirmed = Boolean(b.customer_completed_at);
    const updateData: Record<string, unknown> = {
      pro_completed_at: now,
      // Mark when the pro confirmed (starts the 72h auto-confirm window).
      marked_done_at: now,
      // Two-sided: the first party to confirm moves the job to
      // pending_confirmation; it becomes Completed only when both confirm.
      status: bothConfirmed ? 'completed' : 'pending_confirmation',
    };
    if (bothConfirmed) {
      updateData.completed_at = now;
    }
    const { error } = await service
      .from('bookings')
      .update(updateData)
      .eq('id', b.id)
      .eq('provider_id', b.provider_id)
      .select('id')
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: 'Could not confirm job completion.' }, { status: 503 });
    }
    return NextResponse.json({
      ok: true,
      message: bothConfirmed ? 'Both parties confirmed job completion.' : 'Job completion confirmed by Pro.',
      pro_completed_at: now,
      completed_at: bothConfirmed ? now : b.completed_at,
      status: bothConfirmed ? 'completed' : b.status,
      bothConfirmed,
    });
  }

  // role === 'customer'
  if (!isCustomer) {
    return NextResponse.json({ error: 'Only the customer can confirm job completion and submit a review.' }, { status: 403 });
  }
  // Customer can confirm while the job is still awaiting the other party
  // ('confirmed') or after the pro has marked it done ('pending_confirmation').
  // Re-confirming an already-completed/cancelled job is rejected (409) for idempotency.
  const canConfirm =
    b.payment_status === 'paid' &&
    (b.status === 'confirmed' || b.status === 'pending_confirmation');
  if (!canConfirm) {
    return NextResponse.json({ error: 'Job completion requires a paid, confirmed booking.' }, { status: 409 });
  }
  const rating = typeof body.rating === 'number' ? body.rating : null;
  const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
  if (rating != null && (!Number.isFinite(rating) || rating < 1 || rating > 5)) {
    return NextResponse.json({ error: 'Rating must be between 1 and 5.' }, { status: 400 });
  }
  if (comment && comment.length > 500) {
    return NextResponse.json({ error: 'Comment is required (max 500 characters).' }, { status: 400 });
  }

  const now = new Date().toISOString();
  const bothConfirmed = Boolean(b.pro_completed_at);
  const updateData: Record<string, unknown> = {
    customer_completed_at: now,
    // Mark when the customer confirmed (starts the 72h auto-confirm window if
    // the pro hasn't confirmed yet).
    marked_done_at: b.marked_done_at ?? now,
    // Two-sided: the first party to confirm moves the job to
    // pending_confirmation; it becomes Completed only when both confirm.
    status: bothConfirmed ? 'completed' : 'pending_confirmation',
  };
  if (bothConfirmed) {
    updateData.completed_at = now;
  }
  if (rating != null) {
    updateData.customer_rating = rating;
  }
  if (comment) {
    updateData.customer_review = comment;
  }

  const { error: updateError } = await service
    .from('bookings')
    .update(updateData)
    .eq('id', b.id)
    .eq('customer_id', b.customer_id)
    .select('id')
    .maybeSingle();
  if (updateError) {
    return NextResponse.json({ error: 'Could not confirm job completion.' }, { status: 503 });
  }

  // Only upsert a review when the customer actually supplied a rating + comment.
  if (rating != null && comment) {
    const { error: reviewError } = await service
      .from('reviews')
      .upsert({
        id: `review-${b.code}`,
        booking_id: b.id,
        booking_code: b.code,
        customer_id: b.customer_id,
        provider_id: b.provider_id,
        reviewer_name: b.customer_name ?? 'Customer',
        rating,
        service: b.provider_name ? `${b.provider_name} service` : '',
        comment,
      }, { onConflict: 'booking_id' });
    if (reviewError) {
      return NextResponse.json({ error: 'Review could not be saved.' }, { status: 503 });
    }
  }

  return NextResponse.json({
    ok: true,
    message: bothConfirmed ? 'Both parties confirmed job completion.' : 'Job completion confirmed by customer.',
    customer_completed_at: now,
    completed_at: bothConfirmed ? now : b.completed_at,
    customer_rating: rating ?? undefined,
    customer_review: comment ?? undefined,
    status: bothConfirmed ? 'completed' : b.status,
    bothConfirmed,
  });
}
