-- Rollback for phase_al_lock_booking_dates.sql
-- Restores the booking update rules saved before phase_al ran.
-- WARNING: customers and Pros will again be able to change booking dates.

begin;

set local search_path = public, pg_temp;

do $$
declare
  step record;
begin
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_al') then
    raise exception 'Nothing to roll back: phase_al has no saved state.';
  end if;

  for step in
    select statement from security_backup.restore_steps where phase = 'phase_al' order by id
  loop
    execute step.statement;
  end loop;
end
$$;

delete from security_backup.restore_steps where phase = 'phase_al';

commit;
