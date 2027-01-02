-- Read only: one SELECT. It changes no data and no settings.
-- Can the app save checklist ticks (the checklist_state column of bookings)?
-- Run the whole file in the SQL Editor. Every row should say PASS.
--
-- This reads permissions and rules. It does not try a write, so the last proof
-- is ticking one box in the app and seeing it after a refresh.

with
booking_table as (
  select c.oid, c.relrowsecurity
  from pg_class c
  where c.oid = 'public.bookings'::regclass
),
update_policies as (
  select p.policyname, p.permissive,
    coalesce(p.qual, '') as reads_rows,
    coalesce(p.with_check, p.qual, '') as writes_rows
  from pg_policies p
  where p.schemaname = 'public' and p.tablename = 'bookings'
    and p.cmd in ('UPDATE', 'ALL')
    and p.roles && array['authenticated', 'public']::name[]
),
select_policies as (
  select p.policyname
  from pg_policies p
  where p.schemaname = 'public' and p.tablename = 'bookings'
    and p.cmd in ('SELECT', 'ALL')
    and p.roles && array['authenticated', 'public']::name[]
),
browser_guard as (
  select pg_get_functiondef(p.oid) as body
  from pg_trigger t
  join pg_proc p on p.oid = t.tgfoid
  where t.tgrelid = 'public.bookings'::regclass and not t.tgisinternal
    and t.tgenabled <> 'D' and p.proname = 'limit_browser_booking_updates'
),
other_rules as (
  select t.tgname
  from pg_trigger t
  join pg_proc p on p.oid = t.tgfoid
  where t.tgrelid = 'public.bookings'::regclass and not t.tgisinternal
    and t.tgenabled <> 'D' and p.proname <> 'limit_browser_booking_updates'
    and p.prosrc ilike '%checklist_state%'
),
checks (position, check_name, ok, detail) as (
  select 1, 'Signed-in users may update checklist_state',
    has_column_privilege('authenticated', 'public.bookings', 'checklist_state', 'UPDATE'),
    ''
  union all
  select 2, 'Signed-in users may read id, code and checklist_state',
    has_column_privilege('authenticated', 'public.bookings', 'id', 'SELECT')
      and has_column_privilege('authenticated', 'public.bookings', 'code', 'SELECT')
      and has_column_privilege('authenticated', 'public.bookings', 'checklist_state', 'SELECT'),
    ''
  union all
  select 3, 'A read rule exists for bookings',
    not (select relrowsecurity from booking_table) or exists (select 1 from select_policies),
    coalesce((select string_agg(policyname, ', ') from select_policies), '')
  union all
  select 4, 'The customer may update their own booking',
    not (select relrowsecurity from booking_table) or exists (
      select 1 from update_policies
      where permissive = 'PERMISSIVE'
        and reads_rows like '%customer_id%' and writes_rows like '%customer_id%'),
    coalesce((select string_agg(policyname, ', ') from update_policies), 'no update rule')
  union all
  select 5, 'The assigned Pro may update the booking',
    not (select relrowsecurity from booking_table) or exists (
      select 1 from update_policies
      where permissive = 'PERMISSIVE'
        and reads_rows like '%pros%' and writes_rows like '%pros%'),
    coalesce((select string_agg(policyname, ', ') from update_policies), 'no update rule')
  union all
  select 6, 'No extra rule narrows updates',
    not exists (select 1 from update_policies where permissive <> 'PERMISSIVE'),
    coalesce((select string_agg(policyname, ', ') from update_policies
      where permissive <> 'PERMISSIVE'), '')
  union all
  select 7, 'The browser guard keeps checklist changes',
    -- No guard means nothing is undone.
    not exists (select 1 from browser_guard where body !~ 'array\[''checklist_state'''),
    case when exists (select 1 from browser_guard) then 'guard is on' else 'no guard' end
  union all
  select 8, 'No other booking trigger handles checklist_state',
    not exists (select 1 from other_rules),
    coalesce((select string_agg(tgname, ', ') from other_rules), '')
)
select check_name, case when ok then 'PASS' else 'FAIL' end as result, detail
from checks
order by position;
