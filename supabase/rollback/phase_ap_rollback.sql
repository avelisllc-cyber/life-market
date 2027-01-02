-- Rollback for phase_ap_private_photos.sql
-- Removes the new rules. Buckets, files and captions are kept, so no photo is
-- lost. Photos already moved to storage stay hidden until phase_ap runs again.
-- WARNING: the other person on a booking can again replace a proof photo.

begin;

set local search_path = public, pg_temp;

do $$
begin
  if not exists (select 1 from security_backup.restore_steps where phase = 'phase_ap') then
    raise exception 'Nothing to roll back: phase_ap has no saved state.';
  end if;
end
$$;

drop policy if exists "Booking participants read chat photos" on storage.objects;
drop policy if exists "Booking participants upload chat photos" on storage.objects;
drop policy if exists "Published portfolio photos are visible" on storage.objects;
drop policy if exists "Pros and admins read portfolio photos" on storage.objects;
drop policy if exists "Pros upload portfolio photos" on storage.objects;
drop policy if exists "Pros delete unpublished portfolio photos" on storage.objects;
drop policy if exists "Proof files removed only by uploader while open" on storage.objects;
drop policy if exists "Proof and chat files are never changed" on storage.objects;

drop policy if exists "Booking participants caption own booking proofs" on public.booking_proofs;
drop policy if exists "Proof caption only by uploader while open" on public.booking_proofs;
drop policy if exists "Proof removal only by uploader while open" on public.booking_proofs;
drop policy if exists "Proof records only for own files" on public.booking_proofs;

drop trigger if exists mask_booking_proof_caption on public.booking_proofs;
drop function if exists public.mask_booking_proof_caption();
drop function if exists public.proof_slot_is_free(uuid, text);
drop function if exists public.is_published_portfolio_photo(text);

revoke update (caption) on public.booking_proofs from authenticated;

do $$
declare
  step record;
begin
  for step in
    select statement from security_backup.restore_steps where phase = 'phase_ap' order by id
  loop
    execute step.statement;
  end loop;
  delete from security_backup.restore_steps where phase = 'phase_ap';
end
$$;

notify pgrst, 'reload schema';

commit;
