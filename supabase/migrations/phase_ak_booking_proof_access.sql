-- phase_ak_booking_proof_access.sql
-- Lets the customer and the assigned Pro upload and view Before/After proof.
--
-- The assigned Pro is found through bookings.provider_id. bookings.pro_id is
-- empty on every booking and is not used.
--
-- Rules:
--   view   : customer, assigned Pro, admin
--   upload : customer or assigned Pro, while the booking is open and unlocked
--   delete : only your own upload, while the booking is open and unlocked
--
-- Run after phase_ai_lock_permissions.sql. No table data or file is changed.
-- Rollback: supabase/rollback/phase_ak_rollback.sql

begin;

set local search_path = public, pg_temp;

do $$
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Run phase_ai_lock_permissions.sql first.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 0) Save the current rules (only on the first run)
-- ---------------------------------------------------------------------------
do $$
declare
  privilege_name text;
begin
  if exists (select 1 from security_backup.restore_steps where phase = 'phase_ak') then
    return;
  end if;

  insert into security_backup.restore_steps (phase, statement)
  select 'phase_ak', format(
    'create policy %I on %I.%I as %s for %s to %s%s%s',
    p.policyname, p.schemaname, p.tablename, p.permissive, p.cmd,
    (select string_agg(quote_ident(r), ', ') from unnest(p.roles) as r),
    coalesce(' using (' || p.qual || ')', ''),
    coalesce(' with check (' || p.with_check || ')', '')
  )
  from pg_policies p
  where (p.schemaname = 'public' and p.tablename = 'booking_proofs')
    or (p.schemaname = 'storage' and p.tablename = 'objects'
      and p.policyname like '%booking proof objects');

  -- Table rights the rules below need. Only the missing ones are added.
  foreach privilege_name in array array['select', 'insert', 'delete']
  loop
    if not has_table_privilege('authenticated', 'public.booking_proofs', privilege_name) then
      execute format('grant %s on public.booking_proofs to authenticated', privilege_name);
      insert into security_backup.restore_steps (phase, statement)
      values ('phase_ak', format('revoke %s on public.booking_proofs from authenticated', privilege_name));
    end if;
  end loop;

  -- Marker so that a rollback is possible even if nothing above matched.
  insert into security_backup.restore_steps (phase, statement)
  values ('phase_ak', 'select 1');
end
$$;

-- ---------------------------------------------------------------------------
-- 1) Remove the old rules. "Admins manage booking proofs" stays.
-- ---------------------------------------------------------------------------
drop policy if exists "Customers read own booking proofs" on public.booking_proofs;
drop policy if exists "Customers insert own booking proofs" on public.booking_proofs;
drop policy if exists "Customers delete own booking proofs" on public.booking_proofs;
drop policy if exists "Booking participants read booking proofs" on public.booking_proofs;
drop policy if exists "Booking participants insert booking proofs" on public.booking_proofs;
drop policy if exists "Booking participants delete own booking proofs" on public.booking_proofs;

drop policy if exists "Customers read own booking proof objects" on storage.objects;
drop policy if exists "Customers upload own booking proof objects" on storage.objects;
drop policy if exists "Customers delete own booking proof objects" on storage.objects;
drop policy if exists "Booking participants read booking proof objects" on storage.objects;
drop policy if exists "Booking participants upload booking proof objects" on storage.objects;
drop policy if exists "Booking participants delete own booking proof objects" on storage.objects;

alter table public.booking_proofs enable row level security;

-- ---------------------------------------------------------------------------
-- 2) Proof records
-- ---------------------------------------------------------------------------
create policy "Booking participants read booking proofs"
  on public.booking_proofs for select to authenticated
  using (
    exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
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

create policy "Booking participants insert booking proofs"
  on public.booking_proofs for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
        and b.status in ('confirmed', 'pending_confirmation')
        and b.proof_locked_at is null
        and (
          b.customer_id::text = auth.uid()::text
          or exists (
            select 1 from public.pros p
            where p.id::text = b.provider_id::text and p.user_id::text = auth.uid()::text
          )
        )
    )
  );

-- The bookings lookup is itself limited to the customer, the Pro and admins.
create policy "Booking participants delete own booking proofs"
  on public.booking_proofs for delete to authenticated
  using (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
        and b.status in ('confirmed', 'pending_confirmation')
        and b.proof_locked_at is null
    )
  );

-- ---------------------------------------------------------------------------
-- 3) Proof files: bookings/<booking id>/<file>
-- ---------------------------------------------------------------------------
create policy "Booking participants read booking proof objects"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'booking-proofs'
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

create policy "Booking participants upload booking proof objects"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'booking-proofs'
    and (storage.foldername(name))[1] = 'bookings'
    and exists (
      select 1 from public.bookings b
      where b.id::text = (storage.foldername(objects.name))[2]
        and b.status in ('confirmed', 'pending_confirmation')
        and b.proof_locked_at is null
        and (
          b.customer_id::text = auth.uid()::text
          or exists (
            select 1 from public.pros p
            where p.id::text = b.provider_id::text and p.user_id::text = auth.uid()::text
          )
        )
    )
  );

create policy "Booking participants delete own booking proof objects"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'booking-proofs'
    and owner_id = auth.uid()::text
    and (storage.foldername(name))[1] = 'bookings'
    and exists (
      select 1 from public.bookings b
      where b.id::text = (storage.foldername(objects.name))[2]
        and b.status in ('confirmed', 'pending_confirmation')
        and b.proof_locked_at is null
    )
  );

commit;
