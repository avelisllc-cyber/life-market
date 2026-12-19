import assert from 'node:assert/strict';
import test from 'node:test';
import { loadAccountProfile } from '../lib/supabase/account-profile.ts';

const session = {
  user: {
    id: 'customer-1',
    email: 'customer@example.com',
    user_metadata: { full_name: 'Customer One' },
  },
};

function createClient({ profile, onInsert, onUpdate }) {
  return {
    from(table) {
      if (table === 'profiles') {
        return {
          select() {
            return {
              eq() {
                return { maybeSingle: async () => ({ data: profile, error: null }) };
              },
            };
          },
          insert(values) {
            onInsert(values);
            return {
              select() {
                return {
                  maybeSingle: async () => ({ data: values, error: null }),
                };
              },
            };
          },
          update(values) {
            onUpdate(values);
            return {
              eq() {
                return {
                  select() {
                    return {
                      maybeSingle: async () => ({ data: { ...profile, ...values }, error: null }),
                    };
                  },
                };
              },
            };
          },
        };
      }
      return {
        select() {
          return {
            eq() {
              return {
                order() {
                  return { limit: async () => ({ data: [], error: null }) };
                },
              };
            },
          };
        },
      };
    },
  };
}

test('existing unchanged profiles are read without a write', async () => {
  let writes = 0;
  const profile = {
    id: session.user.id,
    email: session.user.email,
    full_name: session.user.user_metadata.full_name,
    role: 'customer',
    default_zip: null,
    phone: null,
  };
  const client = createClient({
    profile,
    onInsert: () => { writes += 1; },
    onUpdate: () => { writes += 1; },
  });

  const result = await loadAccountProfile(client, session);
  assert.equal(result.ok, true);
  assert.deepEqual(result.profile, profile);
  assert.equal(writes, 0);
});

test('missing profiles are inserted and changed profile fields are updated', async () => {
  let inserted;
  let updated;
  const missingClient = createClient({
    profile: null,
    onInsert: (values) => { inserted = values; },
    onUpdate: () => assert.fail('Unexpected profile update'),
  });
  const insertedResult = await loadAccountProfile(missingClient, session);
  assert.equal(insertedResult.ok, true);
  assert.deepEqual(inserted, {
    id: session.user.id,
    email: session.user.email,
    full_name: session.user.user_metadata.full_name,
  });

  const staleProfile = {
    id: session.user.id,
    email: 'old@example.com',
    full_name: 'Old Name',
    role: 'customer',
    default_zip: null,
    phone: null,
  };
  const changedClient = createClient({
    profile: staleProfile,
    onInsert: () => assert.fail('Unexpected profile insert'),
    onUpdate: (values) => { updated = values; },
  });
  const changedResult = await loadAccountProfile(changedClient, session);
  assert.equal(changedResult.ok, true);
  assert.deepEqual(updated, {
    email: session.user.email,
    full_name: session.user.user_metadata.full_name,
  });
  assert.equal(changedResult.profile.email, session.user.email);
});
