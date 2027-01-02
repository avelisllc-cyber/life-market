-- phase_ap_private_photos.sql
-- Private storage for chat and portfolio photos, and owner-only proof changes.
--
-- Rules:
--   chat photo      view: customer, assigned Pro, admin (same as the messages)
--                   upload: customer or assigned Pro
--                   change or delete: nobody
--   portfolio photo view: everyone once the Pro is approved; before that the
--                   Pro and admins. upload and delete: the Pro, own folder
--   before/after    caption, remove or replace: only the uploader, only while
--                   the booking is open and unlocked. This holds for admins too.
--
-- Run after phase_ak_booking_proof_access.sql, and BEFORE deploying the code
-- that uses these buckets. No table row and no file is changed or deleted.
-- Rollback: supabase/rollback/phase_ap_rollback.sql

begin;

set local search_path = public, pg_temp;

do $$
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Run phase_ai_lock_permissions.sql first.';
  end if;
  if to_regclass('public.pros_public') is null then
    raise exception 'Run phase_ah_public_pros_view.sql first.';
  end if;
  if not exists (select 1 from pg_policies
      where schemaname = 'public' and tablename = 'booking_proofs'
        and policyname = 'Booking participants read booking proofs') then
    raise exception 'Run phase_ak_booking_proof_access.sql first.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 1) Private buckets, 5 MB per file
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('booking-chat-photos', 'booking-chat-photos', false, 5242880,
    array['image/jpeg','image/png','image/webp','image/gif']),
  ('pro-portfolio-photos', 'pro-portfolio-photos', false, 5242880,
    array['image/jpeg','image/png','image/webp','image/gif'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------------------
-- 2) Chat photos: bookings/<booking id>/<message>/<file>
-- ---------------------------------------------------------------------------
drop policy if exists "Booking participants read chat photos" on storage.objects;
create policy "Booking participants read chat photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'booking-chat-photos'
    and (storage.foldername(name))[1] = 'bookings'
    and exists (
      select 1 from public.bookings b
      where b.id::text = (storage.foldername(objects.name))[2]
        and (
          b.customer_id::text = auth.uid()::text
          or exists (
            select 1 from public.pros p
            where p.id::text = b.provider_id::text and p.user_id::text = auth.uid()::text
          )
          or public.is_life_market_admin()
        )
    )
  );

drop policy if exists "Booking participants upload chat photos" on storage.objects;
create policy "Booking participants upload chat photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'booking-chat-photos'
    and (storage.foldername(name))[1] = 'bookings'
    and exists (
      select 1 from public.bookings b
      where b.id::text = (storage.foldername(objects.name))[2]
        and (
          b.customer_id::text = auth.uid()::text
          or exists (
            select 1 from public.pros p
            where p.id::text = b.provider_id::text and p.user_id::text = auth.uid()::text
          )
        )
    )
  );

-- ---------------------------------------------------------------------------
-- 3) Portfolio photos: <account id>/<file>
-- ---------------------------------------------------------------------------
-- Visitors cannot read public.pros, so the check runs inside this function. The
-- folder must be the Pro's own, so nobody can publish another account's file.
create or replace function public.is_published_portfolio_photo(object_name text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.pros p
    where p.status = 'approved'
      and split_part(object_name, '/', 1) = coalesce(p.user_id::text, p.id::text)
      and p.portfolio @> jsonb_build_array(jsonb_build_object('path', object_name))
  );
$$;

revoke all on function public.is_published_portfolio_photo(text) from public;
grant execute on function public.is_published_portfolio_photo(text) to anon, authenticated;

drop policy if exists "Published portfolio photos are visible" on storage.objects;
create policy "Published portfolio photos are visible"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'pro-portfolio-photos' and public.is_published_portfolio_photo(name));

drop policy if exists "Pros and admins read portfolio photos" on storage.objects;
create policy "Pros and admins read portfolio photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'pro-portfolio-photos'
    and ((storage.foldername(name))[1] = auth.uid()::text or public.is_life_market_admin())
  );

drop policy if exists "Pros upload portfolio photos" on storage.objects;
create policy "Pros upload portfolio photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'pro-portfolio-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- Only a photo that is not published, for example after a failed application.
drop policy if exists "Pros delete unpublished portfolio photos" on storage.objects;
create policy "Pros delete unpublished portfolio photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'pro-portfolio-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_published_portfolio_photo(name)
  );

-- ---------------------------------------------------------------------------
-- 4) Proof captions
-- ---------------------------------------------------------------------------
alter table public.booking_proofs
  add column if not exists caption text not null default '';

alter table public.booking_proofs drop constraint if exists booking_proofs_caption_length;
alter table public.booking_proofs
  add constraint booking_proofs_caption_length check (char_length(caption) <= 300);

-- Contact details are hidden in captions, as they are in chat messages.
create or replace function public.mask_booking_proof_caption()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  result text := coalesce(new.caption, '');
begin
  result := regexp_replace(result,
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
    '[email hidden - stay inside LifeCrew]', 'gi');
  result := regexp_replace(result,
    '((https?://)?(www\.)?(venmo\.com|paypal\.me|cash\.app|cashapp\.com|zellepay\.com)/[^[:space:]]+)',
    '[off-platform payment link hidden - stay inside LifeCrew]', 'gi');
  result := regexp_replace(result,
    '([+]?[[:space:].-]*1[[:space:].-]*)?(\(?[0-9]{3}\)?[[:space:].-]*)[0-9]{3}[[:space:].-]*[0-9]{4}',
    '[phone hidden - stay inside LifeCrew]', 'g');
  result := regexp_replace(result,
    '\m(venmo|zelle|cash[[:space:]]*app|cashapp|paypal)\M',
    '[off-platform payment service hidden - stay inside LifeCrew]', 'gi');
  result := regexp_replace(result,
    '(^|[^A-Za-z0-9._%+-])@[A-Za-z0-9][A-Za-z0-9._-]{1,}',
    E'\\1[off-platform handle hidden - stay inside LifeCrew]', 'gi');
  result := regexp_replace(result,
    '(^|[^A-Za-z0-9_])\$[A-Za-z][A-Za-z0-9_]{2,}',
    E'\\1[off-platform handle hidden - stay inside LifeCrew]', 'gi');
  new.caption := left(result, 300);
  return new;
end;
$$;

drop trigger if exists mask_booking_proof_caption on public.booking_proofs;
create trigger mask_booking_proof_caption
  before insert or update on public.booking_proofs
  for each row execute function public.mask_booking_proof_caption();

-- The browser may change the caption and nothing else.
do $$
begin
  if has_table_privilege('authenticated', 'public.booking_proofs', 'update')
      and not exists (select 1 from security_backup.restore_steps where phase = 'phase_ap') then
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_ap', 'grant update on public.booking_proofs to authenticated');
  end if;
end
$$;
revoke update on public.booking_proofs from authenticated, anon;
grant update (caption) on public.booking_proofs to authenticated;

-- ---------------------------------------------------------------------------
-- 5) Only the uploader, only while the booking is open and unlocked
-- ---------------------------------------------------------------------------
-- "restrictive" means these apply on top of every other rule, admin rules too.

drop policy if exists "Proof caption only by uploader while open" on public.booking_proofs;
drop policy if exists "Booking participants caption own booking proofs" on public.booking_proofs;
create policy "Booking participants caption own booking proofs"
  on public.booking_proofs for update to authenticated
  using (
    uploaded_by = auth.uid()
    and exists (select 1 from public.bookings b where b.id = booking_proofs.booking_id)
  )
  with check (uploaded_by = auth.uid());

create policy "Proof caption only by uploader while open"
  on public.booking_proofs as restrictive for update to authenticated
  using (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
        and b.status in ('confirmed', 'pending_confirmation')
        and b.proof_locked_at is null
    )
  )
  with check (uploaded_by = auth.uid());

drop policy if exists "Proof removal only by uploader while open" on public.booking_proofs;
create policy "Proof removal only by uploader while open"
  on public.booking_proofs as restrictive for delete to authenticated
  using (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
        and b.status in ('confirmed', 'pending_confirmation')
        and b.proof_locked_at is null
    )
  );

-- A newer row hides an older one, so adding over another person's photo is
-- the same as removing it. A policy cannot read its own table; a function can.
create or replace function public.proof_slot_is_free(target_booking uuid, target_kind text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select not exists (
    select 1 from public.booking_proofs p
    where p.booking_id = target_booking and p.kind = target_kind
      and p.uploaded_by is distinct from auth.uid()
  );
$$;

revoke all on function public.proof_slot_is_free(uuid, text) from public, anon;
grant execute on function public.proof_slot_is_free(uuid, text) to authenticated;

-- The record must point at a file this account uploaded for this booking.
drop policy if exists "Proof records only for own files" on public.booking_proofs;
create policy "Proof records only for own files"
  on public.booking_proofs as restrictive for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and public.proof_slot_is_free(booking_id, kind)
    and storage_path like 'bookings/' || booking_id::text || '/%'
    and exists (
      select 1 from storage.objects o
      where o.bucket_id = 'booking-proofs' and o.name = storage_path
        and o.owner_id = auth.uid()::text
    )
  );

drop policy if exists "Proof files removed only by uploader while open" on storage.objects;
create policy "Proof files removed only by uploader while open"
  on storage.objects as restrictive for delete to authenticated
  using (
    bucket_id <> 'booking-proofs'
    or (
      owner_id = auth.uid()::text
      and exists (
        select 1 from public.bookings b
        where b.id::text = (storage.foldername(objects.name))[2]
          and b.status in ('confirmed', 'pending_confirmation')
          and b.proof_locked_at is null
      )
    )
  );

-- Saved files are never overwritten or moved from the browser.
drop policy if exists "Proof and chat files are never changed" on storage.objects;
create policy "Proof and chat files are never changed"
  on storage.objects as restrictive for update to authenticated
  using (bucket_id not in ('booking-proofs', 'booking-chat-photos'))
  with check (bucket_id not in ('booking-proofs', 'booking-chat-photos'));

-- ---------------------------------------------------------------------------
-- 6) Rights the move script needs (it runs with the server key)
-- ---------------------------------------------------------------------------
do $$
declare
  item record;
begin
  for item in
    select * from (values
      ('public.messages', 'select'), ('public.messages', 'update'),
      ('public.pros', 'select'), ('public.pros', 'update'),
      ('public.bookings', 'select'), ('public.bookings', 'update')
    ) as needed(table_name, privilege)
  loop
    if not has_table_privilege('service_role', item.table_name, item.privilege) then
      execute format('grant %s on %s to service_role', item.privilege, item.table_name);
      insert into security_backup.restore_steps (phase, statement)
      values ('phase_ap', format('revoke %s on %s from service_role', item.privilege, item.table_name));
    end if;
  end loop;

  -- Marker so that a rollback is possible even if nothing above was needed.
  insert into security_backup.restore_steps (phase, statement)
  select 'phase_ap', 'select 1'
  where not exists (select 1 from security_backup.restore_steps
    where phase = 'phase_ap' and statement = 'select 1');
end
$$;

notify pgrst, 'reload schema';

commit;
