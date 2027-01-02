-- Rollback for phase_an_private_booking_columns.sql
-- Restores the booking read rights saved before phase_an ran.
-- WARNING: Pros will again be able to read customer emails and unpaid bookings.

begin;

set local search_path = public, pg_temp;

do $$
declare
  step record;
begin
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_an') then
    raise exception 'Nothing to roll back: phase_an has no saved state.';
  end if;

  for step in
    select statement from security_backup.restore_steps where phase = 'phase_an' order by id
  loop
    execute step.statement;
  end loop;
end
$$;

delete from security_backup.restore_steps where phase = 'phase_an';

notify pgrst, 'reload schema';

commit;
