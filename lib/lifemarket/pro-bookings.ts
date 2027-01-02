// The booking columns the browser may read. The customer's email, saved address,
// Stripe IDs and checkout data are deliberately not listed: the database does not
// let the browser select them (phase_an). Customers get their own email and
// saved address through my_booking_contacts().
export const BOOKING_COLUMNS = 'id, code, created_at, status, category, provider_id, provider_name, customer_id, customer_name, customer_address, customer_city, customer_zip, customer_rating, customer_review, selected_package, add_ons, checklist_state, total_amount, base_amount, addons_amount, platform_fee, customer_platform_fee, protection_fee, pro_payout, applied_commission_rate, commission_amount, pro_payout_amount, payment_mode, payment_status, payment_receipt_sent_at, hold_expires_at, service_date, preferred_date, preferred_time_slot, alternate_date, alternate_time_slot, accepted_date, accepted_time_slot, cancelled_at, cancelled_by, cancellation_fee, refunded_at, refunded_amount, pro_completed_at, customer_completed_at, completed_at, proof_locked_at, cslb_license_number, cslb_notice_acknowledged, legal_accepted_at, legal_version';

export const PRO_BOOKING_COLUMNS = BOOKING_COLUMNS;

// Until the customer has paid, the Pro does not need to know who or where.
export function forPro<T extends Record<string, unknown>>(row: T, viewerId: string): T {
  const unpaid = row.status === 'pending_payment' || row.payment_status === 'pending';
  if (!unpaid || row.customer_id === viewerId) return row;
  return { ...row, customer_name: null, customer_address: null, customer_city: null, customer_zip: null };
}
