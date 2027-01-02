-- Rollback for phase_ak_booking_proof_access.sql
-- Restores the proof rules saved before phase_ak ran.
-- WARNING: Pros will again be unable to upload or view proof.

begin;

set local search_path = public, pg_temp;

do $$
declare
  policy_row record;
  step record;
begin
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_ak') then
    raise exception 'Nothing to roll back: phase_ak has no saved state.';
  end if;

  for policy_row in
    select schemaname, tablename, policyname from pg_policies
    where (schemaname = 'public' and tablename = 'booking_proofs')
      or (schemaname = 'storage' and tablename = 'objects'
        and policyname like '%booking proof objects')
  loop
    execute format('drop policy %I on %I.%I',
      policy_row.policyname, policy_row.schemaname, policy_row.tablename);
  end loop;

  for step in
    select statement from security_backup.restore_steps where phase = 'phase_ak' order by id
  loop
    execute step.statement;
  end loop;
end
$$;

delete from security_backup.restore_steps where phase = 'phase_ak';

commit;
