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

test('missing profiles are inserted from the sign-in details', async () => {
  let inserted;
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

});

test('a saved display name survives the next sign-in and nothing is written back', async () => {
  const renamed = {
    id: session.user.id,
    email: 'old@example.com',
    full_name: 'New Display Name',
    role: 'customer',
    default_zip: null,
    phone: null,
  };
  const client = createClient({
    profile: renamed,
    onInsert: () => assert.fail('Unexpected profile insert'),
    onUpdate: () => assert.fail('Unexpected profile update'),
  });

  const result = await loadAccountProfile(client, session);
  assert.equal(result.ok, true);
  assert.equal(result.profile.full_name, 'New Display Name');
  assert.equal(result.profile.email, session.user.email);
});
