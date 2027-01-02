// An in-memory stand-in for the parts of Supabase and Stripe the booking routes use.
export const ID = '11111111-1111-4111-8111-111111111111';

function fakeService(tables) {
  const from = (table) => {
    const filters = [];
    let patch = null;
    let insert = null;
    let added = null;
    let single = false;
    let max = Infinity;
    const run = () => {
      const all = tables[table] ??= [];
      if (added) {
        // Like the database: one row per id and one review per booking.
        const taken = all.some((row) => row.id === added.id || (table === 'reviews' && row.booking_id === added.booking_id));
        if (taken) return { data: null, error: { code: '23505', message: 'duplicate key' } };
        all.push({ ...added });
        return { data: null, error: null };
      }
      if (insert) {
        if (!all.some((row) => row[insert.key] === insert.values[insert.key])) all.push({ ...insert.values });
        return { data: null, error: null };
      }
      const rows = all.filter((row) => filters.every((filter) => filter(row))).slice(0, max);
      if (patch) rows.forEach((row) => Object.assign(row, patch));
      const copy = rows.map((row) => ({ ...row }));
      return { data: single ? copy[0] ?? null : copy, error: null };
    };
    const query = {
      select: () => query,
      order: () => query,
      or: () => query,
      update: (values) => { patch = values; return query; },
      insert: (values) => { added = values; return query; },
      upsert: (values, options) => { insert = { values, key: options.onConflict }; return query; },
      eq: (key, value) => { filters.push((row) => row[key] === value); return query; },
      is: (key, value) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      in: (key, values) => { filters.push((row) => values.includes(row[key])); return query; },
      lt: (key, value) => { filters.push((row) => row[key] < value); return query; },
      lte: (key, value) => { filters.push((row) => row[key] <= value); return query; },
      limit: (count) => { max = count; return query; },
      maybeSingle: () => { single = true; return query; },
      then: (resolve, reject) => Promise.resolve().then(run).then(resolve, reject),
    };
    return query;
  };
  return { from, auth: { getUser: async (token) => ({ data: { user: { id: token } }, error: null }) } };
}

// A paid, confirmed $100 booking; the Pro's share of it is $80.
export function bookingWorld({ dispute, ...changes } = {}) {
  const booking = {
    id: ID, code: 'LM-1', customer_id: 'customer', provider_id: 'pro-1',
    status: 'confirmed', payment_status: 'paid', total_amount: 100, pro_payout: 80, refunded_amount: 0,
    accepted_date: '2027-01-10', preferred_date: '2027-01-10', service_date: '2027-01-10',
    accepted_time_slot: 'morning', preferred_time_slot: 'morning',
    stripe_payment_intent_id: 'pi_1', stripe_checkout_session_id: null,
    ...changes,
  };
  const tables = {
    bookings: [booking],
    pros: [{ id: 'pro-1', user_id: 'pro-user', cancelled_jobs: 0 }],
    disputes: dispute ? [{ id: 'd1', booking_id: ID, status: dispute }] : [],
    admin_booking_refunds: [],
    provider_payouts: [],
  };
  const world = {
    booking, tables, refunds: [], failRefunds: false,
    session: { id: 'cs_1', status: 'open' },
    service: fakeService(tables),
  };
  world.stripe = {
    paymentIntents: {
      retrieve: async () => ({
        livemode: false, currency: 'usd', status: 'succeeded', amount_received: 10000,
        latest_charge: { disputed: false, amount_refunded: 0 },
      }),
    },
    refunds: {
      async *list() { yield* world.refunds; },
      create: async (params) => {
        if (world.failRefunds) throw new Error('Stripe is unreachable');
        const refund = { id: `re_${world.refunds.length + 1}`, status: 'succeeded', ...params };
        world.refunds.push(refund);
        return refund;
      },
    },
    checkout: {
      sessions: {
        retrieve: async () => ({ ...world.session }),
        expire: async () => { world.session.status = 'expired'; return { ...world.session }; },
      },
    },
  };
  return world;
}
