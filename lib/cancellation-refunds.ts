import type Stripe from 'stripe';
import type { SupabaseClient } from '@supabase/supabase-js';

// Writes the result of a cancellation refund to the booking. Safe to repeat, and
// never lowers a total that a later admin refund has already raised.
export async function syncCancellationRefund(service: SupabaseClient, refund: Stripe.Refund): Promise<void> {
  const bookingId = refund.metadata?.cancellation_booking_id;
  const intentId = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id;
  if (!bookingId || !intentId) throw new Error('Stripe refund is missing its booking or payment intent.');
  const amount = refund.amount / 100;
  const failed = refund.status === 'failed' || refund.status === 'canceled';

  const { data: booking, error } = await service.from('bookings')
    .select('total_amount').eq('id', bookingId).eq('stripe_payment_intent_id', intentId).maybeSingle();
  if (error || !booking) throw new Error(`Could not load the refunded booking: ${error?.message ?? 'not found'}`);
  const full = refund.amount === Math.round(Number(booking.total_amount) * 100);

  const update = service.from('bookings')
    .update(failed
      ? { refunded_amount: 0, payment_status: 'paid', refunded_at: null }
      : {
        refunded_amount: amount,
        payment_status: full ? 'refunded' : 'paid',
        refunded_at: full ? new Date().toISOString() : null,
      })
    .eq('id', bookingId).eq('status', 'cancelled').eq('stripe_payment_intent_id', intentId);
  if (failed) {
    console.error('[cancel] refund failed and needs attention:', bookingId, refund.id);
    update.eq('refunded_amount', amount);
  } else {
    update.lt('refunded_amount', amount);
  }
  const { error: updateError } = await update;
  if (updateError) throw new Error(`Could not record the refund: ${updateError.message}`);
}
