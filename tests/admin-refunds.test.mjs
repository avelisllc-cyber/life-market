import assert from 'node:assert/strict';
import test from 'node:test';
import { executeAdminRefund, syncAdminRefund } from '../lib/lifemarket/admin-refunds.ts';

function setup(refund, charge) {
  const calls = [];
  const stripe = { charges: { async retrieve(id) { calls.push({ chargeId: id }); return charge; } } };
  const service = { async rpc(name, args) { calls.push({ name, args }); return { data: args.p_state, error: null }; } };
  return { calls, run: () => syncAdminRefund(stripe, service, refund) };
}
const refund = {
  id: 're_123', payment_intent: 'pi_123', charge: 'ch_123',
  metadata: { admin_refund_operation_id: 'operation-123' },
};

test('records the cumulative Stripe charge refund when a refund succeeds', async () => {
  const { calls, run } = setup({ ...refund, status: 'succeeded' }, {
    currency: 'usd', payment_intent: 'pi_123', amount_refunded: 7500,
  });
  assert.equal(await run(), 'succeeded');
  assert.deepEqual(calls[1], { name: 'finish_admin_booking_refund', args: {
    p_operation_id: 'operation-123', p_payment_intent_id: 'pi_123',
    p_refund_id: 're_123', p_state: 'succeeded', p_refunded_cents: 7500,
  } });
});

test('keeps pending refunds pending and never records them as paid out', async () => {
  const { calls, run } = setup({ ...refund, status: 'pending' }, null);
  assert.equal(await run(), 'pending');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].args.p_refunded_cents, null);
});

test('uses the current charge total when a refund fails after submission', async () => {
  const { calls, run } = setup({ ...refund, status: 'failed' }, {
    currency: 'usd', payment_intent: 'pi_123', amount_refunded: 0,
  });
  assert.equal(await run(), 'failed');
  assert.equal(calls[1].args.p_refunded_cents, 0);
});

test('rejects mismatched charges and missing operation metadata', async () => {
  const mismatched = setup({ ...refund, status: 'succeeded' }, {
    currency: 'usd', payment_intent: 'pi_other', amount_refunded: 100,
  });
  await assert.rejects(mismatched.run(), /does not match/);
  const missing = setup({ ...refund, metadata: {} }, null);
  await assert.rejects(missing.run(), /missing its admin operation/);
});

test('does not report success when the persisted refund state is unknown', async () => {
  const stripe = { charges: { async retrieve() { return { currency: 'usd', payment_intent: 'pi_123', amount_refunded: 100 }; } } };
  const service = { async rpc() { return { data: null, error: null }; } };
  await assert.rejects(syncAdminRefund(stripe, service, { ...refund, status: 'succeeded' }), /persisted refund state/);
});

function refundFixture({ pending = null, remaining = 10000, createdAt = new Date().toISOString(), refundId = null } = {}) {
  const calls = [];
  let refundedCents = 10000 - remaining;
  const intent = { id: 'pi_123', livemode: false, currency: 'usd', status: 'succeeded', amount_received: 10000, latest_charge: 'ch_123' };
  const stripe = {
    paymentIntents: { async retrieve() { return intent; } },
    charges: { async retrieve() { return { currency: 'usd', payment_intent: 'pi_123', amount_captured: 10000, amount_refunded: refundedCents }; } },
    refunds: {
      async create(params, options) {
        calls.push({ params, options });
        const amount = params.amount ?? (10000 - refundedCents);
        refundedCents += amount;
        return { ...refund, amount, status: 'succeeded' };
      },
      async retrieve(id) { calls.push({ retrieve: id }); return { ...refund, amount: pending?.amount_cents ?? 0, status: 'pending' }; },
    },
  };
  const service = {
    from() { return { select() { return { eq() { return this; }, async maybeSingle() { return { data: pending, error: null }; } }; } }; },
    async rpc(name, args) {
      calls.push({ name, args });
      if (name === 'start_admin_booking_refund' || name === 'start_admin_partial_refund') return { data: { id: 'operation-123', created_at: createdAt, stripe_refund_id: refundId }, error: null };
      return { data: args.p_state, error: null };
    },
  };
  const booking = { id: 'booking-123', total_amount: 100, refunded_amount: 0, stripe_payment_intent_id: 'pi_123' };
  return { calls, stripe, service, booking };
}

test('full and partial refunds use the durable operation id and requested cents', async () => {
  for (const [action, cents] of [['full_refund', null], ['partial_refund', 1250]]) {
    const f = refundFixture();
    const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', action, cents, false);
    assert.equal(result.status, 200);
    assert.equal(result.refundState, 'succeeded');
    const request = f.calls.find((call) => call.params);
    assert.equal(request.options.idempotencyKey, 'admin-refund-operation-123');
    assert.equal(request.params.payment_intent, 'pi_123');
    assert.equal(request.params.amount, cents ?? undefined);
    assert.equal(f.calls[0].args.p_expected_refunded_cents, 0);
    assert.equal(f.calls.at(-1).args.p_state, 'succeeded');
  }
});

test('rejects excessive refunds and does not create another action', async () => {
  for (const cents of [100, 101]) {
    const f = refundFixture({ remaining: 100 });
    const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'partial_refund', cents, false);
    assert.equal(result.status, 400);
    assert.equal(f.calls.length, 0);
  }
  const f = refundFixture();
  f.booking.refunded_amount = 90;
  const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'partial_refund', 1000, false);
  assert.equal(result.status, 400);
  assert.equal(f.calls.length, 0);
});

test('stores the optional reason internally without sending it to Stripe', async () => {
  const f = refundFixture();
  const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'partial_refund', 1250, false, 'Service issue');
  assert.equal(result.status, 200);
  assert.equal(f.calls[0].name, 'start_admin_partial_refund');
  assert.equal(f.calls[0].args.p_reason, 'Service issue');
  const request = f.calls.find((call) => call.params);
  assert.equal(request.params.amount, 1250);
  assert.equal(result.refundAmountCents, 1250);
  assert.equal(result.refundedAmountCents, 1250);
  assert.equal(result.remainingAmountCents, 8750);
  assert.ok(!JSON.stringify(request.params).includes('Service issue'));
});

test('rejects a Stripe refund amount that differs from the submitted amount', async () => {
  const f = refundFixture();
  f.stripe.refunds.create = async () => ({ ...refund, amount: 1200, status: 'succeeded' });
  await assert.rejects(executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'partial_refund', 1250, false), /amount does not match/);
  assert.ok(!f.calls.some((call) => call.name === 'finish_admin_booking_refund'));
});

test('reports an already refunded Stripe payment as a conflict without creating an operation', async () => {
  const f = refundFixture({ remaining: 0 });
  const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'full_refund', null, false);
  assert.equal(result.status, 409);
  assert.match(result.message, /already fully refunded/);
  assert.equal(f.calls.length, 0);
});

test('retries an existing refund without issuing a second Stripe refund', async () => {
  const pending = { action: 'partial_refund', amount_cents: 500 };
  const f = refundFixture({ pending, refundId: 're_existing' });
  const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'partial_refund', 500, false);
  assert.equal(result.status, 200);
  assert.equal(result.refundState, 'pending');
  assert.equal(result.refundedAmountCents, undefined);
  assert.match(result.message, /pending/);
  assert.ok(f.calls.some((call) => call.retrieve === 're_existing'));
  assert.ok(!f.calls.some((call) => call.params));
});

test('does not retry unresolved operations after the Stripe idempotency window', async () => {
  const pending = { action: 'full_refund', amount_cents: null };
  const f = refundFixture({ pending, createdAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() });
  const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'full_refund', null, false);
  assert.equal(result.status, 409);
  assert.match(result.message, /too old/);
  assert.ok(!f.calls.some((call) => call.params));
});

test('blocks a different refund while a prior refund is unresolved', async () => {
  const f = refundFixture({ pending: { action: 'partial_refund', amount_cents: 500 } });
  const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'partial_refund', 600, false);
  assert.equal(result.status, 409);
  assert.match(result.message, /different pending refund/);
  assert.equal(f.calls.length, 0);
});

test('retries an uncertain Stripe request with the original idempotency key', async () => {
  const f = refundFixture({ pending: { action: 'partial_refund', amount_cents: 500 } });
  const result = await executeAdminRefund(f.stripe, f.service, f.booking, 'admin-1', 'partial_refund', 500, false);
  assert.equal(result.status, 200);
  assert.equal(f.calls.find((call) => call.params).options.idempotencyKey, 'admin-refund-operation-123');
});
