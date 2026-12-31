import assert from 'node:assert/strict';
import test from 'node:test';
import {
  calculateCheckoutAmounts,
  calculateCustomerFees,
  calculateEstimatedNet,
  calculatePayoutBreakdown,
  fetchCommissionRates,
  fetchCommissionSettings,
  normalizeCommissionRates,
} from '../lib/payout.ts';

test('default tier commissions are deducted once from the Pro payout', () => {
  for (const [tier, commission] of [['Bronze Pro', 18], ['Silver Pro', 16], ['Gold Pro', 15]]) {
    const result = calculateCheckoutAmounts(100, 25, tier);
    assert.equal(result.commissionAmount, commission);
    assert.equal(result.proPayoutAmount, 125 - commission);
    assert.equal(result.platformFee, 3.75);
    assert.equal(result.protectionFee, 2.5);
    assert.equal(result.totalAmount, 131.25);
  }
});

test('customer fees follow the launch formula, minimums, and $49 combined cap', () => {
  assert.deepEqual(calculateCustomerFees(50), { platformFee: 3, protectionFee: 2 });
  assert.deepEqual(calculateCustomerFees(200), { platformFee: 6, protectionFee: 4 });
  assert.deepEqual(calculateCustomerFees(1200), { platformFee: 29.4, protectionFee: 19.6 });
  assert.equal(calculateCheckoutAmounts(1200, 0, 'Gold Pro').totalAmount, 1249);
  assert.equal(calculateCheckoutAmounts(50, 0, 'Gold Pro').totalAmount, 55);
});

test('estimated net is zero without earnings and uses per-booking tier rates', () => {
  assert.equal(calculatePayoutBreakdown(0, 0).stripeFee, 0);
  assert.equal(calculateEstimatedNet([]), 0);
  assert.equal(calculateEstimatedNet([{ totalAmount: 0 }]), 0);
  for (const [tier, expected] of [['Bronze Pro', 78.8], ['Silver Pro', 80.8], ['Gold Pro', 81.8]]) {
    assert.equal(calculateEstimatedNet([{ totalAmount: 105, baseAmount: 100, protectionFee: 5 }], tier), expected);
  }
});

test('estimated net honors saved payouts and rates, refunds, add-ons, and small fees', () => {
  const booking = { totalAmount: 125, protectionFee: 5, addOnsAmount: 20 };
  assert.equal(calculateEstimatedNet([{ ...booking, proPayoutAmount: 90 }], 'Gold Pro'), 86.22);
  assert.equal(calculateEstimatedNet([{ ...booking, commissionRate: 0.2 }], 'Gold Pro'), 96.22);
  assert.equal(calculateEstimatedNet([{ ...booking, proPayoutAmount: 0 }], 'Gold Pro'), 0);
  assert.equal(calculateEstimatedNet([{ ...booking, paymentStatus: 'refunded' }], 'Gold Pro'), 0);
  assert.equal(calculateEstimatedNet([{ totalAmount: 0.01 }], 'Gold Pro'), 0);
  assert.equal(calculateEstimatedNet([{ totalAmount: 100 }, { totalAmount: 0.01 }], 'Gold Pro'), 81.51);
});

test('configured rates override defaults; missing or invalid values fall back', () => {
  const rates = normalizeCommissionRates([
    { tier: 'Bronze', commission_rate: null },
    { tier: 'Silver', commission_rate: '0.125' },
    { tier: 'Gold', commission_rate: 2 },
  ]);
  assert.deepEqual(rates, { Bronze: 0.18, Silver: 0.125, Gold: 0.15 });
  assert.equal(calculateCheckoutAmounts(100, 0, 'Silver', rates).commissionAmount, 12.5);
});

test('commission rate loads deduplicate requests and briefly cache the result', async () => {
  let reads = 0;
  const client = {
    from(table) {
      assert.equal(table, 'admin_commission_settings');
      reads += 1;
      return {
        select() {
          return {
            abortSignal() {
              return new Promise((resolve) => setTimeout(() => resolve({
                data: [{ tier: 'Gold', commission_rate: 0.14 }],
                error: null,
              }), 5));
            },
          };
        },
      };
    },
  };

  const [first, second, adminRead] = await Promise.all([
    fetchCommissionRates(client),
    fetchCommissionRates(client),
    fetchCommissionSettings(client),
  ]);
  const cached = await fetchCommissionRates(client);
  assert.equal(reads, 1);
  assert.deepEqual(first, { Bronze: 0.18, Silver: 0.16, Gold: 0.14 });
  assert.deepEqual(second, first);
  assert.deepEqual(cached, first);
  assert.deepEqual(adminRead, {
    data: [{ tier: 'Gold', commission_rate: 0.14 }],
    error: null,
  });
});
