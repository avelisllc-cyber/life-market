import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Customers must still see and resume their own unpaid bookings after
// phase_an hides the contact columns from the browser.

const mocks = {
  '@/lib/supabaseClient': 'export const isSupabaseConfigured = true; export const getSupabaseClient = () => globalThis.privateTestClient;',
  '@/lib/lifeMarket': 'export const maskContactDetails = value => ({ value, wasFiltered: false });',
  'next/server': 'export class NextRequest {} export const NextResponse = { json: (body, init) => Response.json(body, init) };',
  'stripe': 'export default class Stripe {}',
  '@supabase/supabase-js': 'export const createClient = () => globalThis.privateTestPublicClient;',
  '@/lib/supabase/commission-rates': 'export const getCommissionRates = async () => ({ Bronze: 0.18, Silver: 0.16, Gold: 0.15 });',
  '@/lib/supabase/env': 'export const getSupabaseEnvironment = () => ({ url: "https://example.test", anonKey: "test-key" });',
  '@/lib/supabase/service': 'export const getServiceClient = () => globalThis.privateTestService;',
  '@/lib/stripe-config': 'export const configuredStripeKey = () => "sk_test_dummy"; export const configuredWebhookSecret = () => "whsec_dummy";',
  '@/lib/booking-cron': 'export const developmentHoldCleanupEnabled = () => false; export const scheduleDevelopmentHoldCleanup = () => {};',
  '@/lib/checkout-readiness': 'export const checkoutReadiness = () => ({ ready: true });',
  '@/lib/booking-holds': 'export const cleanupBookingHolds = async () => ({ processed: 0, failures: 0 });',
};
const files = {
  '@/lib/payout': '../lib/payout.ts',
  '@/lib/booking-limits': '../lib/booking-limits.ts',
  '@/lib/lifemarket/availability': '../lib/lifemarket/availability.ts',
  '@/lib/lifemarket/add-ons': '../lib/lifemarket/add-ons.ts',
  '@/lib/lifemarket/legal': '../lib/lifemarket/legal.ts',
  '@/lib/lifemarket/booking-display': '../lib/lifemarket/booking-display.ts',
  '@/lib/lifemarket/pro-bookings': '../lib/lifemarket/pro-bookings.ts',
  '@/lib/lifemarket/checklist-sync': '../lib/lifemarket/checklist-sync.ts',
};
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '@/lib/lifemarket/photo-storage') {
      return { url: new URL('../lib/lifemarket/photo-storage.ts', import.meta.url).href, shortCircuit: true };
    }
    if (specifier in mocks) return { url: `data:text/javascript,${encodeURIComponent(mocks[specifier])}`, shortCircuit: true };
    if (specifier in files) return { url: new URL(files[specifier], import.meta.url).href, shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
const { loadBookings, saveBooking } = await import('../lib/dataService.ts');
const { POST: reserve } = await import('../app/api/bookings/route.ts');

const futureDate = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
const ago = (minutes) => new Date(Date.now() - minutes * 60000).toISOString();
const ahead = (minutes) => new Date(Date.now() + minutes * 60000).toISOString();

const PRIVATE = ['customer_email', 'saved_address_id', 'checkout_parameters',
  'stripe_payment_intent_id', 'stripe_checkout_session_id'];

const booking = (changes) => ({
  id: 'booking-mine', code: 'LM-mine', customer_id: 'customer-1', provider_id: 'pro-1',
  provider_name: 'Test Pro', category: 'home-cleaning', status: 'pending_payment',
  payment_status: 'pending', payment_mode: 'stripe', preferred_date: futureDate,
  preferred_time_slot: 'morning', selected_package: { hours: 2 }, add_ons: [], total_amount: 105,
  applied_commission_rate: 0.18, customer_name: 'Ana', customer_email: 'ana@example.test',
  customer_address: '1 Main St', customer_city: 'Los Angeles', customer_zip: '90012',
  saved_address_id: 'address-1', hold_expires_at: ahead(10), hold_expiration_processing: false,
  created_at: ago(5), ...changes,
});

// The browser's view of the database. `migrated` applies the phase_an rules:
// private columns cannot be selected and a Pro sees paid bookings only.
function browser(rows, userId, { migrated = true, contactsError = null } = {}) {
  const pros = [{ id: 'pro-1', user_id: 'pro-user' }];
  const isPro = (row) => pros.some((pro) => pro.id === row.provider_id && pro.user_id === userId);
  const paid = (row) => row.status !== 'pending_payment' && row.payment_status !== 'pending';
  const visible = (row) => row.customer_id === userId || (isPro(row) && (!migrated || paid(row)));
  const selects = [];
  globalThis.privateTestClient = {
    auth: { getSession: async () => ({ data: { session: { user: { id: userId } } }, error: null }) },
    rpc: async (name) => {
      assert.equal(name, 'my_booking_contacts');
      if (!migrated) return { data: null, error: { code: 'PGRST202', message: 'function not found' } };
      if (contactsError) return { data: null, error: contactsError };
      return { data: rows.filter((row) => row.customer_id === userId).map((row) => ({
        booking_id: row.id, customer_email: row.customer_email, saved_address_id: row.saved_address_id,
      })), error: null };
    },
    from(table) {
      const filters = [];
      let columns = '*';
      let single = false;
      const run = () => {
        if (table === 'messages') return { data: [], error: null };
        const source = table === 'pros' ? pros : rows.filter(visible);
        const names = columns.split(',').map((name) => name.trim());
        if (table === 'bookings') {
          selects.push(columns);
          if (migrated && (columns === '*' || names.some((name) => PRIVATE.includes(name)))) {
            return { data: null, error: { code: '42501', message: 'permission denied for table bookings' } };
          }
        }
        const found = source.filter((row) => filters.every((filter) => filter(row))).map((row) =>
          columns === '*' ? { ...row } : Object.fromEntries(names.map((name) => [name, row[name] ?? null])));
        return { data: single ? found[0] ?? null : found, error: null };
      };
      const query = {
        select: (value) => { columns = value; return query; },
        eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
        in: (key, values) => { filters.push((row) => values.includes(row[key])); return query; },
        order: () => query,
        range: () => query,
        maybeSingle: () => { single = true; return query; },
        then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
      };
      return query;
    },
  };
  return selects;
}

// The server side of "continue to payment": the service role sees every column.
function server(rows) {
  globalThis.privateTestPublicClient = { from: () => ({
    select() { return this; }, eq() { return this; },
    async maybeSingle() {
      return { data: { hourly_rate: 50, loyalty_tier: 'Bronze', category: 'home-cleaning', full_name: 'Test Pro', custom_addons: [] }, error: null };
    },
  }) };
  globalThis.privateTestService = {
    auth: { getUser: async () => ({ data: { user: { id: 'customer-1' } }, error: null }) },
    rpc: async () => ({ data: [], error: null }),
    from() {
      const filters = [];
      let patch = null;
      let single = false;
      const run = () => {
        const found = rows.filter((row) => filters.every((filter) => filter(row)));
        if (patch) found.forEach((row) => Object.assign(row, patch));
        const copy = found.map((row) => ({ ...row }));
        return { data: single ? copy[0] ?? null : copy, error: null };
      };
      const query = {
        select: () => query,
        update: (values) => { patch = values; return query; },
        insert: () => assert.fail('Resuming must not create a second booking.'),
        eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
        gte: (key, value) => { filters.push((row) => row[key] >= value); return query; },
        gt: (key, value) => { filters.push((row) => row[key] > value); return query; },
        is: (key, value) => { filters.push((row) => (row[key] ?? null) === value); return query; },
        maybeSingle: () => { single = true; return query; },
        then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
      };
      return query;
    },
  };
}

// The same fields the site sends when a customer continues to payment.
function resume(loaded) {
  process.env.NEXT_PUBLIC_APP_URL = 'https://example.test';
  return reserve({
    headers: new Headers({ Authorization: 'Bearer test-token' }),
    json: async () => ({
      bookingCode: loaded.code, providerId: loaded.providerId, hourlyRate: 50, hours: loaded.hours, addOns: [],
      booking: {
        date: loaded.date, timeSlot: loaded.timeSlot,
        alternateDate: loaded.alternateDate, alternateTimeSlot: loaded.alternateTimeSlot,
        customerName: loaded.customerName, customerEmail: loaded.customerEmail,
        customerAddress: loaded.customerAddress, customerCity: loaded.customerCity,
        customerZip: loaded.customerZip, savedAddressId: loaded.savedAddressId,
        totalAmount: loaded.totalAmount, legalAcknowledged: true,
      },
    }),
  });
}

function assertOwnUnpaid(found) {
  assert.equal(found.pendingPayment, true);
  assert.equal(found.paymentStatus, 'pending');
  assert.equal(found.customerEmail, 'ana@example.test');
  assert.equal(found.savedAddressId, 'address-1');
  assert.equal(found.customerAddress, '1 Main St');
}

test('a customer still sees their own unpaid booking and can resume it', async () => {
  for (const hold of [{ hold_expires_at: ahead(10) }, { hold_expires_at: ago(1) }]) {
    const rows = [booking(hold)];
    const selects = browser(rows, 'customer-1');
    const loaded = await loadBookings();
    assert.equal(loaded.ok, true, loaded.error);
    assert.equal(loaded.data.length, 1);
    assertOwnUnpaid(loaded.data[0]);
    assert.equal(selects.includes('*'), false);

    server(rows);
    const response = await resume(loaded.data[0]);
    assert.equal(response.status, 200, `${JSON.stringify(hold)} ${await response.clone().text()}`);
    assert.equal((await response.json()).bookingId, 'booking-mine');
    // Without the email the server would refuse, so it has to be loaded.
    assert.equal((await resume({ ...loaded.data[0], customerEmail: undefined })).status, 409);
  }
});

test('syncing an unpaid booking keeps the customer contact fields', async () => {
  browser([booking()], 'customer-1');
  const [loaded] = (await loadBookings()).data;
  const result = await saveBooking(loaded, false);
  assert.equal(result.ok, true, result.error);
  assertOwnUnpaid(result.data);
});

test('the new code also works before phase_an has been run', async () => {
  browser([booking()], 'customer-1', { migrated: false });
  const loaded = await loadBookings();
  assert.equal(loaded.ok, true, loaded.error);
  assertOwnUnpaid(loaded.data[0]);
});

test('a failed contact lookup is reported and never shown as a booking without an email', async () => {
  browser([booking()], 'customer-1', { contactsError: { code: '503', message: 'unavailable' } });
  const loaded = await loadBookings();
  assert.equal(loaded.ok, false);
  assert.equal(loaded.error, 'unavailable');
});

test('a Pro loads paid bookings without the customer email', async () => {
  browser([
    booking(),
    booking({ id: 'booking-paid', code: 'LM-paid', status: 'confirmed', payment_status: 'paid' }),
  ], 'pro-user');
  const loaded = await loadBookings();
  assert.equal(loaded.ok, true, loaded.error);
  assert.deepEqual(loaded.data.map((item) => item.code), ['LM-paid']);
  assert.equal(loaded.data[0].customerEmail, undefined);
  assert.equal(loaded.data[0].savedAddressId, undefined);
});
