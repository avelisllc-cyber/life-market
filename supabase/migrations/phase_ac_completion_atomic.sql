-- phase_ac_completion_atomic.sql
-- Atomic completion: lock proofs + upsert provider payout ledger in one place.
--
-- Fixes: bookings that reached completion (or have both completion timestamps)
-- without proof_locked_at / provider_payouts rows. Idempotent and safe to re-run.

-- 1) Ensure the columns exist (idempotent).
alter table public.bookings
  add column if not exists proof_locked_at timestamptz;

-- 2) Single function that finalizes completion: lock proofs + upsert payout.
create or replace function public.finalize_booking_completion()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_gross_cents integer;
  v_fee_cents integer;
  v_net_cents integer;
  v_completed_at timestamptz;
begin
  -- Determine whether this row is fully completed: status completed OR both
  -- completion timestamps present. Handle either the status transition or the
  -- individual timestamp updates so we never miss a payout/lock.
  if coalesce(new.status, '') <> 'completed'
     and (new.pro_completed_at is null or new.customer_completed_at is null) then
    return new;
  end if;

  -- Lock proofs (idempotent).
  new.proof_locked_at := coalesce(new.proof_locked_at, now());

  v_completed_at := coalesce(new.completed_at, now());

  v_gross_cents := round(coalesce(new.total_amount, 0) * 100)::integer;
  v_fee_cents := round(coalesce(new.platform_fee, 0) * 100)::integer;
  v_net_cents := round(coalesce(new.pro_payout, 0) * 100)::integer;

  insert into public.provider_payouts (
    booking_id,
    provider_id,
    customer_id,
    gross_amount_cents,
    platform_fee_cents,
    net_amount_cents,
    currency,
    status,
    available_at
  ) values (
    new.id,
    new.provider_id,
    new.customer_id,
    v_gross_cents,
    v_fee_cents,
    v_net_cents,
    'usd',
    'pending_clearance',
    v_completed_at + interval '48 hours'
  )
  on conflict (booking_id) do update set
    gross_amount_cents = excluded.gross_amount_cents,
    platform_fee_cents = excluded.platform_fee_cents,
    net_amount_cents = excluded.net_amount_cents,
    currency = excluded.currency,
    status = 'pending_clearance',
    available_at = excluded.available_at,
    updated_at = now();

  return new;
end;
$$;

-- 3) Single BEFORE trigger: stamp proof_locked_at AND upsert the payout
--    atomically whenever the row becomes completed (status or timestamps).
drop trigger if exists lock_proofs_on_complete on public.bookings;
drop trigger if exists trg_ensure_provider_payout_ledger on public.bookings;
drop trigger if exists trg_finalize_booking_completion on public.bookings;
create trigger trg_finalize_booking_completion
  before update of status, pro_completed_at, customer_completed_at, completed_at on public.bookings
  for each row
  when (
    new.status = 'completed'
    or (new.pro_completed_at is not null and new.customer_completed_at is not null)
  )
  execute function public.finalize_booking_completion();

-- 5) Backfill/reconcile: lock + upsert payouts for bookings that are already
--    completed (or have both timestamps) but are missing either.
create or replace function public.backfill_booking_completion_ledger()
returns table (booking_id uuid, locked boolean, payout_upserted boolean)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  v_locked boolean;
  v_payout boolean;
begin
  for r in
    select b.id, b.status, b.pro_completed_at, b.customer_completed_at, b.completed_at,
           b.total_amount, b.platform_fee, b.pro_payout, b.provider_id, b.customer_id
    from public.bookings b
    where b.status = 'completed'
       or (b.pro_completed_at is not null and b.customer_completed_at is not null)
  loop
    -- Lock proofs if missing.
    update public.bookings
      set proof_locked_at = coalesce(proof_locked_at, coalesce(completed_at, now()))
      where id = r.id
      returning proof_locked_at into v_locked;

    -- Upsert the payout ledger (idempotent on booking_id).
    insert into public.provider_payouts (
      booking_id, provider_id, customer_id,
      gross_amount_cents, platform_fee_cents, net_amount_cents,
      currency, status, available_at
    ) values (
      r.id, r.provider_id, r.customer_id,
      round(coalesce(r.total_amount, 0) * 100)::integer,
      round(coalesce(r.platform_fee, 0) * 100)::integer,
      round(coalesce(r.pro_payout, 0) * 100)::integer,
      'usd', 'pending_clearance',
      coalesce(r.completed_at, now()) + interval '48 hours'
    )
    on conflict (booking_id) do update set
      gross_amount_cents = excluded.gross_amount_cents,
      platform_fee_cents = excluded.platform_fee_cents,
      net_amount_cents = excluded.net_amount_cents,
      currency = excluded.currency,
      status = 'pending_clearance',
      available_at = excluded.available_at,
      updated_at = now();

    v_payout := true;
    booking_id := r.id;
    locked := (v_locked is not null);
    payout_upserted := v_payout;
    return next;
  end loop;
  return;
end;
$$;

grant execute on function public.backfill_booking_completion_ledger() to authenticated;

-- 6) Reject UPDATE/DELETE/INSERT on booking_proofs once the booking is locked.
create or replace function public.guard_booking_proof_writes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_locked timestamptz;
begin
  select proof_locked_at into v_locked
  from public.bookings
  where id = coalesce(new.booking_id, old.booking_id);

  if v_locked is not null then
    raise exception 'Booking proofs are locked after completion' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists guard_booking_proof_writes on public.booking_proofs;
create trigger guard_booking_proof_writes
  before insert or update or delete on public.booking_proofs
  for each row
  execute function public.guard_booking_proof_writes();

-- 7) Guard payouts from being deleted/changed to non-pending once cleared by admins
--    is out of scope; but prevent deleting payout rows for completed bookings.
create or replace function public.guard_provider_payout_writes()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if exists (
      select 1 from public.bookings b
      where b.id = old.booking_id
        and (b.proof_locked_at is not null or b.status = 'completed')
    ) then
      raise exception 'Cannot delete payout for a completed booking' using errcode = 'P0001';
    end if;
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_provider_payout_writes on public.provider_payouts;
create trigger guard_provider_payout_writes
  before delete on public.provider_payouts
  for each row
  execute function public.guard_provider_payout_writes();