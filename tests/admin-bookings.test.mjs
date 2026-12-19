import assert from 'node:assert/strict';
import test from 'node:test';
import { loadAdminBookings, mapAdminBookings } from '../lib/lifemarket/admin-bookings.ts';

const booking = {
  id: 'booking-1',
  code: 'LM-001',
  customer_id: 'customer-1',
  customer_name: 'Booking customer',
  customer_email: 'booking@example.test',
  provider_id: 'pro-1',
  pro_id: null,
  provider_name: 'Booked Pro',
  category: 'plumbing',
  status: 'confirmed',
  payment_status: 'paid',
  service_date: '2026-01-01',
  preferred_date: '2026-01-02',
  preferred_time_slot: 'morning',
  accepted_date: '2026-01-03',
  accepted_time_slot: 'evening',
  total_amount: '105.00',
  platform_fee: '9.00',
  pro_payout: '91.00',
};
const dispute = { id: 'booking-1', dispute_status: 'opened' };
const payment = { id: 'booking-1', applied_commission_rate: '0.18', commission_amount: '18.00', pro_payout_amount: '82.00' };
const paymentDetails = { id: 'booking-1', stripe_payment_intent_id: 'pi_test', payout_status: 'held', refunded_amount: '5.00' };
const pros = [{ id: 'pro-1', user_id: 'pro-user-1', full_name: 'Pro Name', business_name: 'Pro Business' }];
const profiles = [
  { id: 'customer-1', full_name: 'Account customer', email: 'account@example.test' },
  { id: 'pro-user-1', full_name: 'Pro Account', email: 'pro@example.test' },
];

test('maps customer and Pro identities, accepted schedule, checkout amounts and dispute status', () => {
  const [result] = mapAdminBookings([booking], pros, profiles, [dispute], [payment]);
  assert.equal(result.customerName, 'Booking customer');
  assert.equal(result.customerEmail, 'booking@example.test');
  assert.equal(result.customerId, 'customer-1');
  assert.equal(result.customerAccountName, 'Account customer');
  assert.equal(result.customerAccountEmail, 'account@example.test');
  assert.equal(result.providerName, 'Pro Name');
  assert.equal(result.providerBusiness, 'Pro Business');
  assert.equal(result.providerId, 'pro-1');
  assert.equal(result.providerUserId, 'pro-user-1');
  assert.equal(result.providerEmail, 'pro@example.test');
  assert.equal(result.category, 'plumbing');
  assert.equal(result.serviceDate, '2026-01-03');
  assert.equal(result.timeSlot, 'evening');
  assert.equal(result.totalAmount, 105);
  assert.equal(result.commissionRate, 0.18);
  assert.equal(result.commissionAmount, 18);
  assert.equal(result.payoutAmount, 82);
  assert.equal(result.status, 'confirmed');
  assert.equal(result.paymentStatus, 'paid');
  assert.equal(result.disputeStatus, 'opened');
  assert.equal(result.disputeAvailable, true);
});

test('falls back to profile and legacy booking fields without losing zero amounts', () => {
  const [result] = mapAdminBookings([{
    ...booking,
    customer_name: ' ',
    customer_email: null,
    provider_id: null,
    pro_id: 'pro-1',
    accepted_date: null,
    accepted_time_slot: null,
  }], pros, profiles, [dispute], [{ ...payment, commission_amount: 0, pro_payout_amount: null }]);
  assert.equal(result.customerName, 'Account customer');
  assert.equal(result.customerEmail, 'account@example.test');
  assert.equal(result.providerId, 'pro-1');
  assert.equal(result.serviceDate, '2026-01-02');
  assert.equal(result.timeSlot, 'morning');
  assert.equal(result.commissionAmount, 0);
  assert.equal(result.payoutAmount, 91);
});

test('retains booking snapshots when related records are missing', () => {
  const [result] = mapAdminBookings([{
    ...booking,
    customer_name: null,
    customer_email: null,
    total_amount: null,
    platform_fee: null,
    pro_payout: null,
  }], [], [], [{ id: booking.id, dispute_status: null }], []);
  assert.equal(result.customerName, null);
  assert.equal(result.providerName, 'Booked Pro');
  assert.equal(result.providerEmail, null);
  assert.equal(result.totalAmount, null);
  assert.equal(result.commissionAmount, null);
  assert.equal(result.payoutAmount, null);
  assert.equal(result.disputeStatus, null);
  assert.equal(result.disputeAvailable, true);
});

function fakeSupabase({ disputeResult, checkoutResult, paymentResult = { data: [paymentDetails], error: null }, pendingResult = { data: [], error: null } }) {
  const selections = [];
  return {
    selections,
    from(table) {
      return {
        select(columns) {
          selections.push({ table, columns });
          return {
            order() {
              return { async limit() { return { data: [booking], error: null }; } };
            },
            eq() {
              return { async in() { return pendingResult; } };
            },
            async in() {
              if (table === 'pros') return { data: pros, error: null };
              if (table === 'profiles') return { data: profiles, error: null };
              if (columns.includes('dispute_status')) return disputeResult;
              if (columns.includes('commission_amount')) return checkoutResult;
              if (columns.includes('payout_status')) return paymentResult;
              throw new Error(`Unexpected selection: ${columns}`);
            },
          };
        },
      };
    },
  };
}

test('missing dispute column leaves bookings and checkout details visible', async () => {
  const client = fakeSupabase({
    disputeResult: { data: null, error: { message: 'column bookings.dispute_status does not exist' } },
    checkoutResult: { data: [payment], error: null },
  });

  const result = await loadAdminBookings(client);
  assert.equal(result.error, null);
  assert.equal(result.bookings.length, 1);
  assert.equal(result.bookings[0].customerName, 'Booking customer');
  assert.equal(result.bookings[0].providerEmail, 'pro@example.test');
  assert.equal(result.bookings[0].disputeAvailable, false);
  assert.equal(result.bookings[0].commissionAmount, 18);
  assert.match(result.notices.join(' '), /Dispute statuses are unavailable/);
  assert.doesNotMatch(client.selections[0].columns, /dispute_status|commission_amount|pro_payout_amount/);
});

test('null dispute status remains distinguishable from unavailable checkout fields', async () => {
  const client = fakeSupabase({
    disputeResult: { data: [{ id: booking.id, dispute_status: null }], error: null },
    checkoutResult: { data: null, error: { message: 'column commission_amount does not exist' } },
  });
  const result = await loadAdminBookings(client);
  assert.equal(result.bookings.length, 1);
  assert.equal(result.bookings[0].disputeAvailable, true);
  assert.equal(result.bookings[0].disputeStatus, null);
  assert.equal(result.bookings[0].commissionAmount, 9);
  assert.equal(result.bookings[0].payoutAmount, 91);
  assert.match(result.notices.join(' '), /Detailed checkout amounts are unavailable/);
});

test('a missing dispute row is unavailable rather than an unset dispute', async () => {
  const client = fakeSupabase({
    disputeResult: { data: [], error: null },
    checkoutResult: { data: [payment], error: null },
  });
  const result = await loadAdminBookings(client);
  assert.equal(result.bookings.length, 1);
  assert.equal(result.bookings[0].disputeAvailable, false);
  assert.equal(result.bookings[0].disputeStatus, null);
  assert.match(result.notices.join(' '), /Some dispute statuses were not returned/);
});

test('exposes persisted payment state and the exact pending refund for safe retry', async () => {
  const pending = { booking_id: booking.id, action: 'partial_refund', amount_cents: 500 };
  const client = fakeSupabase({
    disputeResult: { data: [dispute], error: null },
    checkoutResult: { data: [payment], error: null },
    pendingResult: { data: [pending], error: null },
  });
  const { bookings } = await loadAdminBookings(client);
  assert.equal(bookings[0].hasPaymentIntent, true);
  assert.equal(bookings[0].payoutStatus, 'held');
  assert.equal(bookings[0].refundedAmount, 5);
  assert.deepEqual(bookings[0].pendingRefund, pending);
});

test('disables payment actions if pending refunds cannot be checked', async () => {
  const client = fakeSupabase({
    disputeResult: { data: [dispute], error: null },
    checkoutResult: { data: [payment], error: null },
    pendingResult: { data: null, error: { message: 'permission denied' } },
  });
  const result = await loadAdminBookings(client);
  assert.equal(result.bookings[0].paymentDetailsAvailable, false);
  assert.match(result.notices.join(' '), /Payment actions are disabled/);
});
