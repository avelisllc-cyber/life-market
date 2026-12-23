-- phase_ab_proof_storage.sql
-- Move Before/After Proof to immutable private storage + DB records after Confirm Completion.
--
-- 1) Private storage bucket `booking-proofs` (not public).
-- 2) `booking_proofs` table: one row per stored image with storage_path, kind,
--    uploaded_by, uploaded_at, and a hard delete/insert guard after locking.
-- 3) `bookings.proof_locked_at` set when the booking reaches `completed`.
-- 4) RLS: owners/admins read their proofs; writes only while unlocked.

-- Private bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'booking-proofs',
  'booking-proofs',
  false,
  5242880,
  array['image/jpeg','image/png','image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg','image/png','image/webp'];

-- Table.
create table if not exists public.booking_proofs (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  kind text not null check (kind in ('before','after')),
  storage_path text not null,
  uploaded_by uuid not null references auth.users(id) on delete cascade,
  uploaded_at timestamptz not null default now(),
  constraint booking_proofs_storage_path_format
    check (storage_path ~ '^bookings/[0-9a-f-]{36}/?(before|after)-[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$')
);

create index if not exists index_booking_proofs_booking
  on public.booking_proofs (booking_id, kind);

alter table public.booking_proofs enable row level security;

drop policy if exists "Customers read own booking proofs" on public.booking_proofs;
create policy "Customers read own booking proofs"
  on public.booking_proofs for select to authenticated
  using (
    exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
        and (b.customer_id = auth.uid() or public.is_life_market_admin())
    )
  );

drop policy if exists "Customers insert own booking proofs" on public.booking_proofs;
create policy "Customers insert own booking proofs"
  on public.booking_proofs for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
        and b.customer_id = auth.uid()
        and b.status = 'confirmed'
    )
  );

drop policy if exists "Customers delete own booking proofs" on public.booking_proofs;
create policy "Customers delete own booking proofs"
  on public.booking_proofs for delete to authenticated
  using (
    exists (
      select 1 from public.bookings b
      where b.id = booking_proofs.booking_id
        and b.customer_id = auth.uid()
        and b.status = 'confirmed'
    )
  );

drop policy if exists "Admins manage booking proofs" on public.booking_proofs;
create policy "Admins manage booking proofs"
  on public.booking_proofs for all to authenticated
  using (public.is_life_market_admin())
  with check (public.is_life_market_admin());

-- Storage object policies scoped to the booking owner's folder.
drop policy if exists "Customers read own booking proof objects" on storage.objects;
create policy "Customers read own booking proof objects"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'booking-proofs'
    and exists (
      select 1 from public.bookings b
      where b.id::text = (storage.foldername(name))[1]
        and (b.customer_id = auth.uid() or public.is_life_market_admin())
    )
  );

drop policy if exists "Customers upload own booking proof objects" on storage.objects;
create policy "Customers upload own booking proof objects"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'booking-proofs'
    and exists (
      select 1 from public.bookings b
      where b.id::text = (storage.foldername(name))[1]
        and b.customer_id = auth.uid()
        and b.status = 'confirmed'
    )
  );

drop policy if exists "Customers delete own booking proof objects" on storage.objects;
create policy "Customers delete own booking proof objects"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'booking-proofs'
    and exists (
      select 1 from public.bookings b
      where b.id::text = (storage.foldername(name))[1]
        and b.customer_id = auth.uid()
        and b.status = 'confirmed'
    )
  );

-- Lock flag on the booking.
alter table public.bookings
  add column if not exists proof_locked_at timestamptz;

-- Lock helper (defined BEFORE any trigger references it; idempotent).
create or replace function public.mark_proofs_locked()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.status = 'completed' then
    new.proof_locked_at := coalesce(new.proof_locked_at, now());
  end if;
  return new;
end;
$$;

-- Lock proofs once the booking is completed (idempotent).
drop trigger if exists lock_proofs_on_complete on public.bookings;
create trigger lock_proofs_on_complete
  before update of status on public.bookings
  for each row
  when (new.status = 'completed' and old.status is distinct from 'completed')
  execute function public.mark_proofs_locked();

-- Prevent tampering with locked proof rows / objects once a booking is completed.
create or replace function public.guard_booking_proof_writes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text;
  v_locked timestamptz;
begin
  select status, proof_locked_at into v_status, v_locked
  from public.bookings
  where id = coalesce(new.booking_id, old.booking_id);

  if v_locked is not null and tg_op <> 'DELETE' then
    raise exception 'Booking proofs are locked after completion' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' and v_locked is not null then
    raise exception 'Booking proofs are locked after completion' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists guard_booking_proof_writes on public.booking_proofs;
create trigger guard_booking_proof_writes
  before insert or update or delete on public.booking_proofs
  for each row execute function public.guard_booking_proof_writes();