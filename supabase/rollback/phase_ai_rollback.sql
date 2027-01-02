-- Rollback for phase_ai_lock_permissions.sql
-- Restores the policies, grants, view and trigger saved before phase_ai ran.
-- WARNING: this also brings back the security problems that phase_ai fixed.

begin;

set local search_path = public, pg_temp;

do $$
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Nothing to roll back: phase_ai has not been applied.';
  end if;
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_ai') then
    raise exception 'Nothing to roll back: phase_ai has no saved state.';
  end if;
end
$$;

drop trigger if exists aaa_limit_browser_pro_writes on public.pros;
drop trigger if exists aaa_limit_browser_booking_updates on public.bookings;
drop trigger if exists zzz_keep_booking_payout_status on public.bookings;
drop function if exists public.limit_browser_pro_writes();
drop function if exists public.limit_browser_booking_updates();
drop function if exists public.keep_booking_payout_status();

do $$
declare
  policy_row record;
  step record;
begin
  for policy_row in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('pros', 'bookings', 'leads')
  loop
    execute format('drop policy %I on public.%I', policy_row.policyname, policy_row.tablename);
  end loop;

  for step in
    select statement from security_backup.restore_steps where phase = 'phase_ai' order by id
  loop
    execute step.statement;
  end loop;
end
$$;

delete from security_backup.restore_steps where phase = 'phase_ai';

notify pgrst, 'reload schema';

commit;
