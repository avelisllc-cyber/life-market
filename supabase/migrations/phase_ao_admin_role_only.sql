-- phase_ao_admin_role_only.sql
-- REVIEW.md item 35. Only accounts with profiles.role = 'admin' are admins.
-- The email address that phase_f wrote into is_life_market_admin() is removed.
--
-- 1) Type your sign-in email on the marked line below.
-- 2) Run the whole file in the SQL Editor.
--
-- It gives that account the admin role, then replaces the admin rule. All of
-- that is one statement: if anything is wrong (for example the account is not
-- found), it stops with an error and NOTHING changes.
--
-- Run after phase_ai_lock_permissions.sql. No other table data is changed.
-- Rollback: supabase/rollback/phase_ao_rollback.sql

do $phase_ao$
declare
  admin_email constant text := lower(trim('TYPE-YOUR-EMAIL-HERE'));  -- <== your email
  found_accounts integer;
  account_id text;
  account_role text;
  rule_source text;
  role_guard boolean;
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Nothing was changed. Run phase_ai_lock_permissions.sql first.';
  end if;

  select count(*), min(u.id::text), min(p.role)
  into found_accounts, account_id, account_role
  from auth.users u
  join public.profiles p on p.id::text = u.id::text
  where lower(u.email) = admin_email;
  if found_accounts <> 1 then
    raise exception 'Nothing was changed. No account was found for "%" (matches: %).',
      admin_email, found_accounts;
  end if;

  select lower(p.prosrc) into rule_source
  from pg_proc p
  where p.oid = 'public.is_life_market_admin()'::regprocedure;

  -- A mistyped address must not move admin access to some other account.
  if account_role is distinct from 'admin'
    and position('auth.jwt' in rule_source) > 0
    and position('''' || admin_email || '''' in rule_source) = 0 then
    raise exception 'Nothing was changed. "%" is not the admin email the database trusts today.',
      admin_email;
  end if;

  -- Keep today's rule for the rollback (first run only).
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_ao') then
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_ao', pg_get_functiondef('public.is_life_market_admin()'::regprocedure));
  end if;

  if account_role is distinct from 'admin' then
    -- The role guard only lets an admin change roles, and the SQL Editor is not
    -- signed in as anyone. It is switched off for this one change only.
    select exists (
      select 1 from pg_trigger
      where tgrelid = 'public.profiles'::regclass
        and tgname = 'prevent_self_role_escalation' and tgenabled <> 'D'
    ) into role_guard;
    if role_guard then
      alter table public.profiles disable trigger prevent_self_role_escalation;
    end if;
    update public.profiles set role = 'admin' where id::text = account_id;
    if role_guard then
      alter table public.profiles enable trigger prevent_self_role_escalation;
    end if;
  end if;

  create or replace function public.is_life_market_admin()
  returns boolean
  language sql
  stable
  security definer
  set search_path = public, pg_temp
  as $rule$
    select exists (
      select 1
      from public.profiles
      where id::text = auth.uid()::text and role = 'admin'
    );
  $rule$;

  -- Last check before anything is saved: ask the new rule as that account.
  perform set_config('request.jwt.claim.sub', account_id, true);
  perform set_config('request.jwt.claims',
    json_build_object('sub', account_id, 'role', 'authenticated')::text, true);
  if not public.is_life_market_admin()
    or not has_function_privilege('authenticated', 'public.is_life_market_admin()', 'execute') then
    raise exception 'Nothing was changed. The new rule would not accept "%".', admin_email;
  end if;
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);
end
$phase_ao$;

-- What you should see: every row says PASS, and your email is listed.
select 'The database no longer checks an email address' as check_name,
  case when position('auth.jwt' in p.prosrc) = 0 then 'PASS' else 'FAIL' end as result
from pg_proc p
where p.oid = 'public.is_life_market_admin()'::regprocedure
union all
select 'Role protection is on',
  case when exists (
    select 1 from pg_trigger
    where tgrelid = 'public.profiles'::regclass
      and tgname = 'prevent_self_role_escalation' and tgenabled <> 'D'
  ) then 'PASS' else 'FAIL' end
union all
select 'Admin account: ' || u.email, 'PASS'
from auth.users u
join public.profiles p on p.id::text = u.id::text
where p.role = 'admin';
