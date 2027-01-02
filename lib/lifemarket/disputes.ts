export const DISPUTE_STATUSES = [
  'Submitted',
  'Under Review',
  'Needs Info',
  'External Chargeback',
  'Resolved (Refunded / Adjusted)',
  'Dismissed',
] as const;

export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];
export type DisputeDecision = 'full_refund' | 'partial_refund' | 'dismissed';
export type DisputeRole = 'customer' | 'pro';

export const OPEN_DISPUTE_STATUSES: readonly DisputeStatus[] = [
  'Submitted',
  'Under Review',
  'Needs Info',
  'External Chargeback',
];

export const CUSTOMER_DISPUTE_REASONS = [
  'No-show',
  'Incomplete work',
  'Damage / quality issue',
  'Overcharge / scope mismatch',
] as const;

export const PRO_DISPUTE_REASONS = [
  'Client no-show / lockout',
  'Late cancellation dispute',
  'Unpaid extra scope',
  'Chargeback defense',
] as const;

// Stripe's statuses for a bank dispute that ended without money being taken.
export function isBankDisputeWon(status: string): boolean {
  return status === 'won' || status === 'warning_closed';
}

export function isOpenDisputeStatus(status: string): status is (typeof OPEN_DISPUTE_STATUSES)[number] {
  return OPEN_DISPUTE_STATUSES.some((openStatus) => openStatus === status);
}

export function isWithinDisputeWindow(appointmentAt: string, now = Date.now()): boolean {
  const appointmentTime = Date.parse(appointmentAt);
  return Number.isFinite(appointmentTime) &&
    now >= appointmentTime &&
    now <= appointmentTime + 72 * 60 * 60 * 1000;
}

export function disputeStatusForDecision(decision: DisputeDecision): DisputeStatus {
  return decision === 'dismissed' ? 'Dismissed' : 'Resolved (Refunded / Adjusted)';
}

export function commissionAfterRefund(
  originalCommission: number,
  totalAmount: number,
  totalRefunded: number,
): number {
  if (!Number.isFinite(originalCommission) || originalCommission < 0 ||
      !Number.isFinite(totalAmount) || totalAmount <= 0 ||
      !Number.isFinite(totalRefunded) || totalRefunded < 0) {
    throw new Error('Commission and refund amounts must be finite and non-negative, with a positive booking total.');
  }
  const remainingRatio = Math.max(0, 1 - Math.min(totalRefunded, totalAmount) / totalAmount);
  return Math.round(originalCommission * remainingRatio * 100) / 100;
}
