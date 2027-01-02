import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

const mocks = {
  'server-only': '',
  '@/lib/email': 'export const sendEmail = async (message) => { globalThis.alertEmails.push(message); return { ok: !globalThis.alertEmailDown }; };',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.alertService;',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { checkIsAdmin } = await import('../lib/supabase/admin-access.ts');
const { sendAdminAlert } = await import('../lib/admin-alerts.ts');

test('only a clear yes from the database makes an admin', async () => {
  const ask = (answer) => checkIsAdmin({ rpc: async (name) => {
    assert.equal(name, 'is_life_market_admin');
    return answer;
  } });
  assert.equal((await ask({ data: true, error: null })).isAdmin, true);
  for (const data of [false, null, 'true', 1]) {
    assert.equal((await ask({ data, error: null })).isAdmin, false);
  }
  const failed = await ask({ data: true, error: { message: 'down' } });
  assert.equal(failed.isAdmin, false);
  assert.equal(failed.error.message, 'down');
});

function setup(t, { address, admins = [] } = {}) {
  t.mock.method(console, 'error', () => {});
  const previous = process.env.ADMIN_ALERT_EMAIL;
  t.after(() => {
    if (previous === undefined) delete process.env.ADMIN_ALERT_EMAIL;
    else process.env.ADMIN_ALERT_EMAIL = previous;
  });
  if (address === undefined) delete process.env.ADMIN_ALERT_EMAIL;
  else process.env.ADMIN_ALERT_EMAIL = address;
  globalThis.alertEmails = [];
  globalThis.alertEmailDown = false;
  globalThis.alertService = { from: (table) => ({ select: () => ({ eq: async (column, value) => {
    assert.deepEqual([table, column, value], ['profiles', 'role', 'admin']);
    return { data: admins.map((email) => ({ email })), error: null };
  } }) }) };
}

test('alerts go to ADMIN_ALERT_EMAIL when it is set', async (t) => {
  setup(t, { address: ' money@example.test ', admins: ['admin@example.test'] });
  assert.equal(await sendAdminAlert('Subject', ['line']), true);
  assert.deepEqual(globalThis.alertEmails.map((email) => email.to), ['money@example.test']);
});

test('without ADMIN_ALERT_EMAIL every admin account gets the alert, with its own key', async (t) => {
  setup(t, { admins: ['one@example.test', 'two@example.test'] });
  assert.equal(await sendAdminAlert('Subject', ['line']), true);
  const [first, second] = globalThis.alertEmails;
  assert.deepEqual([first.to, second.to], ['one@example.test', 'two@example.test']);
  assert.notEqual(first.idempotencyKey, second.idempotencyKey);
});

test('an alert with nobody to receive it, or a failed email, is reported as not sent', async (t) => {
  setup(t);
  assert.equal(await sendAdminAlert('Subject', ['line']), false);
  assert.equal(globalThis.alertEmails.length, 0);
  globalThis.alertService = null;
  assert.equal(await sendAdminAlert('Subject', ['line']), false);
  process.env.ADMIN_ALERT_EMAIL = 'money@example.test';
  globalThis.alertEmailDown = true;
  assert.equal(await sendAdminAlert('Subject', ['line']), false);
});
