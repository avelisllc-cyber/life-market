-- Rollback for phase_ao_admin_role_only.sql
-- Restores the admin rule saved before phase_ao ran (email or role). The app
-- asks the database, so this works without deploying any code.
-- Accounts keep the admin role they were given.

begin;

set local search_path = public, pg_temp;

do $$
declare
  step record;
begin
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_ao') then
    raise exception 'Nothing to roll back: phase_ao has no saved state.';
  end if;

  for step in
    select statement from security_backup.restore_steps where phase = 'phase_ao' order by id
  loop
    execute step.statement;
  end loop;
end
$$;

delete from security_backup.restore_steps where phase = 'phase_ao';

commit;

-- What you should see: one row saying PASS.
select 'The email rule is back' as check_name,
  case when position('auth.jwt' in p.prosrc) > 0 then 'PASS' else 'FAIL' end as result
from pg_proc p
where p.oid = 'public.is_life_market_admin()'::regprocedure;
