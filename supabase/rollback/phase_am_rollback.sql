-- Rollback for phase_am_server_only_reviews.sql
-- Returns the browser rights and removes what phase_am added.
-- WARNING: customers will again be able to change and delete their reviews.

begin;

set local search_path = public, pg_temp;

do $$
declare
  step record;
begin
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_am') then
    raise exception 'Nothing to roll back: phase_am has no saved state.';
  end if;

  for step in
    select statement from security_backup.restore_steps where phase = 'phase_am' order by id
  loop
    execute step.statement;
  end loop;
end
$$;

delete from security_backup.restore_steps where phase = 'phase_am';

notify pgrst, 'reload schema';

commit;
