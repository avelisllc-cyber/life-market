import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  'server-only': 'export {};',
  '@/lib/email': 'export const sendEmail = async (message) => { globalThis.sentEmails.push(message); return { ok: true }; };',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier === '@/lib/lifemarket/translations') {
      return { url: new URL('../lib/lifemarket/translations.ts', import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { sendPaymentConfirmationEmails } = await import('../lib/lifemarket/payment-emails.ts');

test('payment emails neutralize user text, show the address and keep the customer email from the Pro', async () => {
  globalThis.sentEmails = [];
  const booking = {
    id: 'b1', code: 'LM-1', customer_email: 'customer@example.test', provider_id: 'pro-1',
    customer_name: '<a href="https://evil.example">Click</a>\nTotal: 0 www.evil.example',
    customer_address: '1 Main St', customer_city: 'Los Angeles', customer_zip: '90012',
    provider_name: 'Test Pro', category: 'cleaning', total_amount: 105, service_date: '2027-02-01',
  };
  const service = {
    from(table) {
      return {
        select() { return this; }, eq() { return this; }, update() { return this; },
        async maybeSingle() { return { data: table === 'pros' ? { user_id: 'pro-user' } : booking, error: null }; },
      };
    },
    auth: { admin: { getUserById: async () => ({ data: { user: { email: 'pro@example.test' } } }) } },
  };
  await sendPaymentConfirmationEmails(service, 'b1');
  const [toCustomer, toPro] = globalThis.sentEmails;
  for (const email of [toCustomer, toPro]) {
    assert.doesNotMatch(email.html, /<a |evil\.example/);
    assert.doesNotMatch(email.text, /evil\.example|\nTotal: 0/);
    assert.match(email.html, /&lt;a href=&quot;/);
  }
  assert.match(toCustomer.text, /1 Main St, Los Angeles, 90012/);
  assert.doesNotMatch(toPro.text + toPro.html, /customer@example\.test/);
});
