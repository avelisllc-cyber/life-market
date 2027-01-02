import { NextRequest, NextResponse } from 'next/server';
import { getServiceClient } from '@/lib/supabase/service';

// The only place a review is written. The customer of a completed and paid
// booking may review it once. The assigned Pro is bookings.provider_id.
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
  const rating = typeof body.rating === 'number' ? body.rating : 0;
  const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(bookingId)) {
    return NextResponse.json({ error: 'Invalid booking ID.' }, { status: 400 });
  }
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return NextResponse.json({ error: 'Rating must be between 1 and 5.' }, { status: 400 });
  }
  if (!comment || comment.length > 500) {
    return NextResponse.json({ error: 'Comment is required (max 500 characters).' }, { status: 400 });
  }

  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  const userId = token ? (await service.auth.getUser(token)).data.user?.id : undefined;
  if (!userId) {
    return NextResponse.json({ error: 'Sign in required.' }, { status: 401 });
  }

  const { data: booking, error: bookingError } = await service
    .from('bookings')
    .select('id, code, customer_id, provider_id, customer_name, category, status, payment_status')
    .eq('id', bookingId)
    .maybeSingle();
  if (bookingError || !booking) {
    return NextResponse.json({ error: 'Booking not found.' }, { status: 404 });
  }
  if (booking.customer_id !== userId) {
    return NextResponse.json({ error: 'Only the customer can review this booking.' }, { status: 403 });
  }
  // A partial refund leaves payment_status 'paid'; a full refund does not.
  if (booking.status !== 'completed' || booking.payment_status !== 'paid') {
    return NextResponse.json({ error: 'Only a completed and paid booking can be reviewed.' }, { status: 409 });
  }

  // Insert, never upsert: the database refuses a second review of a booking,
  // also when two requests arrive at the same moment.
  const { error: insertError } = await service.from('reviews').insert({
    id: `review-${booking.code}`,
    booking_id: booking.id,
    booking_code: booking.code,
    customer_id: booking.customer_id,
    provider_id: booking.provider_id,
    reviewer_name: booking.customer_name ?? 'Customer',
    rating,
    service: booking.category ?? '',
    comment,
  });
  const alreadyReviewed = insertError?.code === '23505';
  if (insertError && !alreadyReviewed) {
    return NextResponse.json({ error: 'Review could not be saved.' }, { status: 503 });
  }

  let saved = { customer_rating: rating, customer_review: comment };
  if (alreadyReviewed) {
    const { data: existing } = await service
      .from('reviews')
      .select('rating, comment')
      .eq('booking_id', booking.id)
      .maybeSingle();
    if (!existing) {
      return NextResponse.json({ error: 'Review could not be saved.' }, { status: 503 });
    }
    saved = { customer_rating: existing.rating, customer_review: existing.comment };
  }

  // A copy on the booking, so the app knows it has been reviewed. If this fails
  // the review is still saved, and sending it again repairs the copy.
  const { error: copyError } = await service
    .from('bookings')
    .update(saved)
    .eq('id', booking.id)
    .eq('customer_id', booking.customer_id);
  if (copyError) console.error('[review] could not copy the review to booking', booking.code, copyError.message);

  if (alreadyReviewed) {
    return NextResponse.json({ error: 'You already reviewed this booking.', ...saved }, { status: 409 });
  }
  return NextResponse.json({ ok: true, ...saved });
}
