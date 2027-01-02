-- phase_aj_server_grants_lock_providers.sql
-- 1) Gives the server (service_role) the rights existing code needs, only where missing.
-- 2) Closes the unused public.providers table to the browser.
--
-- Run after phase_ai_lock_permissions.sql. No table data is changed or deleted.
-- Rollback: supabase/rollback/phase_aj_rollback.sql

begin;

set local search_path = public, pg_temp;

-- ---------------------------------------------------------------------------
-- 1) Server rights
-- ---------------------------------------------------------------------------
do $$
declare
  item record;
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Run phase_ai_lock_permissions.sql first.';
  end if;

  -- Every right added here is saved, so the rollback removes only those.
  for item in
    select * from (values
      -- Saving a review is an upsert, which needs all three.
      ('public.reviews', 'select'),
      ('public.reviews', 'insert'),
      ('public.reviews', 'update'),
      -- Payout release and the Stripe webhook read and update payouts.
      ('public.provider_payouts', 'select'),
      ('public.provider_payouts', 'update'),
      -- Stripe Connect onboarding and the webhook.
      ('public.pros', 'select'),
      ('public.pros', 'update')
    ) as needed(table_name, privilege)
  loop
    if not has_table_privilege('service_role', item.table_name, item.privilege) then
      execute format('grant %s on %s to service_role', item.privilege, item.table_name);
      insert into security_backup.restore_steps (phase, statement)
      values ('phase_aj', format('revoke %s on %s from service_role', item.privilege, item.table_name));
    end if;
  end loop;

  -- Triggers on public.pros call this function when the server updates a Pro.
  if not has_function_privilege('service_role', 'public.is_life_market_admin()', 'execute') then
    grant execute on function public.is_life_market_admin() to service_role;
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_aj', 'revoke execute on function public.is_life_market_admin() from service_role');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 2) Lock public.providers
-- ---------------------------------------------------------------------------
do $$
declare
  target oid := to_regclass('public.providers');
  still_used_by text;
begin
  if target is null then
    raise notice 'There is no public.providers table. Nothing to lock.';
    return;
  end if;

  -- Stop if something inside the database still reads or writes the table.
  select string_agg(name, ', ') into still_used_by
  from (
    select 'policy ' || p.polname as name
    from pg_depend d
    join pg_policy p on p.oid = d.objid
    where d.classid = 'pg_policy'::regclass and d.refclassid = 'pg_class'::regclass
      and d.refobjid = target and p.polrelid <> target
    union
    select 'view ' || r.ev_class::regclass::text
    from pg_depend d
    join pg_rewrite r on r.oid = d.objid
    where d.classid = 'pg_rewrite'::regclass and d.refclassid = 'pg_class'::regclass
      and d.refobjid = target and r.ev_class <> target
    union
    select 'function ' || p.proname
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.prosrc ~* '(from|join|into|update)\s+(public\.)?providers\M'
  ) as found;

  if still_used_by is not null then
    raise exception 'public.providers is still used by: %. Nothing was changed.', still_used_by;
  end if;

  -- Save the current state for the rollback.
  insert into security_backup.restore_steps (phase, statement)
  select 'phase_aj', 'alter table public.providers disable row level security'
  from pg_class
  where oid = target and not relrowsecurity;

  insert into security_backup.restore_steps (phase, statement)
  select 'phase_aj', format('grant %s %s on public.providers to %s',
    a.privilege_type, saved.column_list, coalesce(quote_ident(r.rolname), 'public'))
  from (
    select '' as column_list, relacl as acl from pg_class where oid = target
    union all
    select '(' || quote_ident(attname) || ')', attacl from pg_attribute
    where attrelid = target and attnum > 0 and not attisdropped
  ) as saved
  cross join lateral aclexplode(saved.acl) as a
  left join pg_roles r on r.oid = a.grantee
  where a.grantee = 0 or r.rolname in ('anon', 'authenticated');

  -- No policy is added: the browser gets nothing. The server is not affected.
  alter table public.providers enable row level security;
  revoke all on public.providers from public, anon, authenticated;
end
$$;

notify pgrst, 'reload schema';

commit;
