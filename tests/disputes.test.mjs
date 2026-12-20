import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CUSTOMER_DISPUTE_REASONS,
  DISPUTE_STATUSES,
  OPEN_DISPUTE_STATUSES,
  PRO_DISPUTE_REASONS,
  commissionAfterRefund,
  disputeStatusForDecision,
  isOpenDisputeStatus,
  isWithinDisputeWindow,
} from '../lib/lifemarket/disputes.ts';

test('disputes expose the expected status and role-specific reason choices', () => {
  assert.deepEqual(DISPUTE_STATUSES, [
    'Submitted', 'Under Review', 'Needs Info', 'External Chargeback',
    'Resolved (Refunded / Adjusted)', 'Dismissed',
  ]);
  assert.equal(CUSTOMER_DISPUTE_REASONS.length, 4);
  assert.equal(PRO_DISPUTE_REASONS.length, 4);
  assert.deepEqual(OPEN_DISPUTE_STATUSES, DISPUTE_STATUSES.slice(0, 4));
  assert.equal(isOpenDisputeStatus('External Chargeback'), true);
  assert.equal(isOpenDisputeStatus('Dismissed'), false);
});

test('opening window allows up to 72 hours after appointment', () => {
  const appointment = Date.parse('2026-01-01T10:00:00.000Z');
  assert.equal(isWithinDisputeWindow(new Date(appointment).toISOString(), appointment + 72 * 60 * 60 * 1000), true);
  assert.equal(isWithinDisputeWindow(new Date(appointment).toISOString(), appointment + 72 * 60 * 60 * 1000 + 1), false);
  assert.equal(isWithinDisputeWindow(new Date(appointment).toISOString(), appointment - 1), false);
  assert.equal(isWithinDisputeWindow('invalid-date', appointment), false);
});

test('decisions and refunds preserve reconciliation outcomes', () => {
  assert.equal(disputeStatusForDecision('full_refund'), 'Resolved (Refunded / Adjusted)');
  assert.equal(disputeStatusForDecision('partial_refund'), 'Resolved (Refunded / Adjusted)');
  assert.equal(disputeStatusForDecision('dismissed'), 'Dismissed');
  assert.equal(commissionAfterRefund(30, 300, 150), 15);
  assert.equal(commissionAfterRefund(30, 300, 300), 0);
  assert.throws(() => commissionAfterRefund(30, 0, 0), /positive booking total/);
});
