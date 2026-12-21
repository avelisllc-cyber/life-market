import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';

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
  customer_rating: number | null;
  customer_review: string | null;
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
  if (!token) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }
  const { data: auth, error: authError } = await service.auth.getUser(token);
  if (authError || !auth.user) {
    return NextResponse.json({ error: 'Your session has expired. Sign in again.' }, { status: 401 });
  }
  const userId = auth.user.id;

  const { data: booking, error: bookingError } = await service
    .from('bookings')
    .select('id, code, customer_id, provider_id, customer_name, provider_name, status, payment_status, pro_completed_at, customer_completed_at, customer_rating, customer_review')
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
    const { error } = await service
      .from('bookings')
      .update({ pro_completed_at: new Date().toISOString() })
      .eq('id', b.id)
      .eq('provider_id', b.provider_id)
      .select('id')
      .maybeSingle();
    if (error) {
      return NextResponse.json({ error: 'Could not confirm job completion.' }, { status: 503 });
    }
    return NextResponse.json({ ok: true, message: 'Job completion confirmed by Pro.', pro_completed_at: new Date().toISOString() });
  }

  // role === 'customer'
  if (!isCustomer) {
    return NextResponse.json({ error: 'Only the customer can confirm job completion and submit a review.' }, { status: 403 });
  }
  if (b.payment_status !== 'paid' || b.status !== 'confirmed') {
    return NextResponse.json({ error: 'Job completion requires a paid, confirmed booking.' }, { status: 409 });
  }
  const rating = typeof body.rating === 'number' ? body.rating : NaN;
  const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
  if (!Number.isFinite(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'Rating must be between 1 and 5.' }, { status: 400 });
  }
  if (!comment || comment.length > 500) {
    return NextResponse.json({ error: 'Comment is required (max 500 characters).' }, { status: 400 });
  }

  // Server-side enforcement: customers submit reviews only; pros never submit ratings/reviews.
  const now = new Date().toISOString();
  const { error: updateError } = await service
    .from('bookings')
    .update({
      customer_completed_at: now,
      customer_rating: rating,
      customer_review: comment,
      status: 'completed',
    })
    .eq('id', b.id)
    .eq('customer_id', b.customer_id)
    .select('id')
    .maybeSingle();
  if (updateError) {
    return NextResponse.json({ error: 'Could not confirm job completion.' }, { status: 503 });
  }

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

  return NextResponse.json({
    ok: true,
    message: 'Job completion confirmed and review submitted.',
    customer_completed_at: now,
    customer_rating: rating,
    customer_review: comment,
  });
}
