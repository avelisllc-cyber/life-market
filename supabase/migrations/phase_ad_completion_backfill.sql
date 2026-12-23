-- phase_ad_completion_backfill.sql
-- Completion backfill/reconcile for lifemarket.
--
-- Goal: any booking that is actually complete (status = 'completed' OR both
-- pro_completed_at + customer_completed_at present) must have
--   bookings.proof_locked_at set and a public.provider_payouts row
-- (status = 'pending_clearance').
--
-- Safe/idempotent: safe to run repeatedly. Does NOT change status of bookings
-- that are only half-confirmed (one completion timestamp missing).

-- 1) Ensure columns exist.
alter table public.bookings
  add column if not exists proof_locked_at timestamptz;

-- 2) guard_booking_proof_writes: BEFORE INSERT OR UPDATE OR DELETE that rejects
--    any write to booking_proofs once the booking is locked (P0001).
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

-- 3) Backfill/reconcile: lock proofs + upsert payout for bookings that are
--    genuinely complete (status completed OR both completion timestamps present).
create or replace function public.backfill_completion_ledger()
returns table (booking_id uuid, action text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
begin
  for r in
    select b.id, b.provider_id, b.customer_id, b.total_amount, b.platform_fee,
           b.pro_payout, b.completed_at, b.status
    from public.bookings b
    where b.status = 'completed'
       or (b.pro_completed_at is not null and b.customer_completed_at is not null)
  loop
    -- Lock proofs (idempotent).
    update public.bookings
      set proof_locked_at = coalesce(proof_locked_at, coalesce(completed_at, now()))
      where id = r.id;

    -- Upsert payout ledger (idempotent on booking_id).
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

    booking_id := r.id;
    action := case when r.status = 'completed' then 'completed' else 'both_timestamps' end;
    return next;
  end loop;
  return;
end;
$$;

grant execute on function public.backfill_completion_ledger() to authenticated;

-- 4) Verify: run this after the backfill. Expect 0 rows for completed bookings
--    missing a lock or a payout row.
select b.id, b.code, b.status, b.proof_locked_at,
       (p.id is not null) as has_payout
from public.bookings b
left join public.provider_payouts p on p.booking_id = b.id
where (b.status = 'completed' or (b.pro_completed_at is not null and b.customer_completed_at is not null))
  and (b.proof_locked_at is null or p.id is null);

-- 5) Verify the lock guard raises P0001 once a booking is locked.
--    (Run on a locked booking; the UPDATE/DELETE should raise.)
-- do $$
-- declare
--   v_id uuid;
-- begin
--   select id into v_id from public.bookings
--   where proof_locked_at is not null limit 1;
--   if v_id is null then raise notice 'no locked booking to test'; return; end if;
--   begin
--     delete from public.booking_proofs where booking_id = v_id limit 1;
--     raise exception 'FAIL: delete allowed on locked booking';
--   exception
--     when sqlstate 'P0001' then raise notice 'OK: P0001 raised on locked booking delete';
--   end;
-- end $$;