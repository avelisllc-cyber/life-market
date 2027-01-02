import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/lifemarket/availability') {
      return { url: new URL('../lib/lifemarket/availability.ts', import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { cancellationQuote, serviceStartsAt } = await import('../lib/lifemarket/cancellation.ts');

test('time slots start on the Los Angeles clock, in winter and summer', () => {
  assert.equal(serviceStartsAt('2027-01-10', 'morning'), Date.parse('2027-01-10T16:00:00Z'));
  assert.equal(serviceStartsAt('2027-07-10', 'morning'), Date.parse('2027-07-10T15:00:00Z'));
  assert.equal(serviceStartsAt('2027-01-10', 'evening'), Date.parse('2027-01-11T00:00:00Z'));
});

test('the fee applies only under 24 hours, and nothing can be cancelled after the start', () => {
  const booking = { date: '2027-01-10', slot: 'morning', totalAmount: 105, proPayout: 85 };
  const start = serviceStartsAt(booking.date, booking.slot);
  const day = 24 * 60 * 60 * 1000;
  assert.equal(cancellationQuote(booking, false, start - day).feeCents, 0);
  assert.deepEqual(cancellationQuote(booking, false, start - day + 1),
    { late: true, feeCents: 2625, refundCents: 7875, proShareCents: 2125 });
  assert.equal(cancellationQuote(booking, true, start - 1).refundCents, 10500);
  assert.equal(cancellationQuote(booking, false, start), null);
  assert.equal(cancellationQuote(booking, true, start), null);
});
