-- phase_an_private_booking_columns.sql
-- Rest of REVIEW.md item 12.
-- 1) The browser can no longer read a booking's customer email, saved address
--    id, checkout data or Stripe ids. Customers read their own email and saved
--    address id through public.my_booking_contacts().
-- 2) A Pro can no longer read a booking that has not been paid for. The
--    customer and admins still can.
--
-- The column list is an allow-list: a column added to public.bookings LATER is
-- hidden from the browser until it is granted, for example
--   grant select (new_column) on public.bookings to authenticated;
--
-- Deploy the new app code first, then run this file. The old code reads
-- bookings with "select *" and would show a load error.
-- Run after phase_ai_lock_permissions.sql. No table data is changed or deleted.
-- Rollback: supabase/rollback/phase_an_rollback.sql

begin;

set local search_path = public, pg_temp;

do $$
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Run phase_ai_lock_permissions.sql first.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 0) Save the current read rights (only on the first run)
-- ---------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from security_backup.restore_steps where phase = 'phase_an') then
    return;
  end if;

  insert into security_backup.restore_steps (phase, statement)
  values ('phase_an', 'revoke select on public.bookings from public, anon, authenticated');

  -- Table-wide rights.
  insert into security_backup.restore_steps (phase, statement)
  select 'phase_an', format('grant select on public.bookings to %s',
    case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end)
  from pg_class c
  cross join lateral aclexplode(c.relacl) as a
  left join pg_roles r on r.oid = a.grantee
  where c.oid = 'public.bookings'::regclass and a.privilege_type = 'SELECT'
    and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'));

  -- Column rights.
  insert into security_backup.restore_steps (phase, statement)
  select 'phase_an', format('grant select (%I) on public.bookings to %s', att.attname,
    case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end)
  from pg_attribute att
  cross join lateral aclexplode(att.attacl) as a
  left join pg_roles r on r.oid = a.grantee
  where att.attrelid = 'public.bookings'::regclass and att.attnum > 0 and not att.attisdropped
    and a.privilege_type = 'SELECT'
    and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'));

  insert into security_backup.restore_steps (phase, statement)
  values
    ('phase_an', 'drop policy if exists "Pros read bookings only after payment" on public.bookings'),
    ('phase_an', 'drop function if exists public.my_booking_contacts()');
end
$$;

-- ---------------------------------------------------------------------------
-- 1) The customer's own contact fields
-- ---------------------------------------------------------------------------
create or replace function public.my_booking_contacts()
returns table (booking_id uuid, customer_email text, saved_address_id text)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select b.id, b.customer_email::text, b.saved_address_id::text
  from public.bookings b
  where b.customer_id::text = auth.uid()::text
$$;

revoke all on function public.my_booking_contacts() from public, anon, authenticated;
grant execute on function public.my_booking_contacts() to authenticated;

-- ---------------------------------------------------------------------------
-- 2) Hide the private columns
-- ---------------------------------------------------------------------------
do $$
declare
  private_columns constant text[] := array[
    'customer_email', 'saved_address_id', 'checkout_parameters',
    'stripe_payment_intent_id', 'stripe_checkout_session_id'
  ];
  readable text;
  role_name text;
  could_read text[] := '{}';
begin
  select string_agg(quote_ident(attname), ', ' order by attnum) into readable
  from pg_attribute
  where attrelid = 'public.bookings'::regclass and attnum > 0 and not attisdropped
    and attname <> all (private_columns);

  -- Only roles that can read bookings today get the shorter list back.
  foreach role_name in array array['anon', 'authenticated']
  loop
    if has_any_column_privilege(role_name, 'public.bookings', 'select') then
      could_read := could_read || role_name;
    end if;
  end loop;

  -- Taking away the table right also takes away the column rights.
  revoke select on public.bookings from public, anon, authenticated;

  foreach role_name in array could_read
  loop
    execute format('grant select (%s) on public.bookings to %I', readable, role_name);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 3) Unpaid bookings: the customer and admins only
-- ---------------------------------------------------------------------------
-- "restrictive" means this is required ON TOP of the existing read rules.
drop policy if exists "Pros read bookings only after payment" on public.bookings;
create policy "Pros read bookings only after payment"
  on public.bookings as restrictive for select to authenticated
  using (
    customer_id::text = auth.uid()::text
    or (status <> 'pending_payment' and payment_status <> 'pending')
    or public.is_life_market_admin()
  );

notify pgrst, 'reload schema';

commit;

-- Every value below should be: false, false, true, true.
select
  has_column_privilege('authenticated', 'public.bookings', 'customer_email', 'select') as browser_reads_email,
  has_column_privilege('authenticated', 'public.bookings', 'stripe_payment_intent_id', 'select') as browser_reads_stripe,
  has_column_privilege('authenticated', 'public.bookings', 'customer_id', 'select') as browser_reads_bookings,
  exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'bookings'
      and policyname = 'Pros read bookings only after payment' and permissive = 'RESTRICTIVE'
  ) as unpaid_rule_exists;
