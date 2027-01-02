-- Read only: this file changes nothing. Run it before and after
-- phase_ao_admin_role_only.sql. It needs phase_ai to have been run.
-- Type your sign-in email on the marked line, then run the whole file.
with me as (
  select lower(trim('TYPE-YOUR-EMAIL-HERE')) as email  -- <== your email
),
account as (
  select u.email, p.role
  from auth.users u
  join public.profiles p on p.id::text = u.id::text
  join me on lower(u.email) = me.email
),
admin_rule as (
  select lower(p.prosrc) as source
  from pg_proc p
  where p.oid = 'public.is_life_market_admin()'::regprocedure
)
select 1 as step, 'Your account was found' as check_name,
  case when exists (select 1 from account) then 'PASS' else 'FAIL' end as result
union all
select 2, 'Your account role',
  'INFO: ' || coalesce((select role from account limit 1), 'no account')
union all
select 3, 'Signed-in users may ask who is an admin',
  case when has_function_privilege('authenticated', 'public.is_life_market_admin()', 'execute')
    then 'PASS' else 'FAIL' end
union all
select 4, 'Admin rule in the database',
  case when (select position('auth.jwt' in source) from admin_rule) > 0
    then 'INFO: email or role (before phase_ao)' else 'INFO: role only (after phase_ao)' end
union all
select 5, 'Accounts with the admin role',
  'INFO: ' || coalesce((
    select string_agg(u.email, ', ' order by u.email)
    from auth.users u join public.profiles p on p.id::text = u.id::text
    where p.role = 'admin'), 'none')
union all
select 6, 'Security phases recorded as run',
  'INFO: ' || coalesce((
    select string_agg(distinct phase, ', ' order by phase)
    from security_backup.restore_steps), 'none')
order by step;
