-- Rollback for phase_aj_server_grants_lock_providers.sql
-- Removes only the server rights phase_aj added and reopens public.providers
-- exactly as it was before.
-- WARNING: this opens public.providers to the browser again.

begin;

set local search_path = public, pg_temp;

do $$
declare
  step record;
begin
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_aj') then
    raise exception 'Nothing to roll back: phase_aj has no saved state.';
  end if;

  for step in
    select statement from security_backup.restore_steps where phase = 'phase_aj' order by id
  loop
    execute step.statement;
  end loop;
end
$$;

delete from security_backup.restore_steps where phase = 'phase_aj';

notify pgrst, 'reload schema';

commit;
