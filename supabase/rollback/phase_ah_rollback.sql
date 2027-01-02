-- Rollback for phase_ah_public_pros_view.sql
-- Run only AFTER phase_ai has been rolled back AND the code that reads
-- pros_public has been reverted. Otherwise the marketplace stops loading.

begin;

do $$
begin
  if to_regclass('security_backup.restore_steps') is not null and exists (
    select 1 from security_backup.restore_steps where phase = 'phase_ai'
  ) then
    raise exception 'Roll back phase_ai first (supabase/rollback/phase_ai_rollback.sql).';
  end if;
end
$$;

drop view if exists public.pros_public;

notify pgrst, 'reload schema';

commit;
