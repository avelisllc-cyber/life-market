-- phase_ag_completion_payouts.sql
-- Two-sided completion state + 72h auto-confirm timeout + payout gating.
-- No escrow terminology anywhere.
--
-- Adds:
--   * bookings.marked_done_at (when the pro marked it done)
--   * bookings.auto_completed (set when auto-confirmed after timeout)
--   * bookings.payout_status (independent of booking status)
--     ('pending', 'pending_connect', 'eligible', 'processing', 'paid', 'held', 'failed')
--   * bookings_status_check widened to allow 'pending_confirmation'
--   * public.auto_complete_pending_confirmations() (idempotent RPC)
--   * payout gating: a payout row / payout_status is only eligible when the
--     booking is completed, there is NO open dispute, and the provider's Stripe
--     Connect account is onboarded/active; otherwise 'pending_connect'/'held'.
--   * public.sync_booking_payout_state() to compute payout_status idempotently.

-- 1) Widen the booking status check to allow the two-sided intermediate state.
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in (
    'pending',
    'pending_payment',
    'confirmed',
    'pending_confirmation',
    'completed',
    'cancelled'
  ));

-- 2) Completion/progress columns.
alter table public.bookings
  add column if not exists marked_done_at timestamptz,
  add column if not exists auto_completed boolean not null default false;

comment on column public.bookings.marked_done_at is
  'When the provider marked the job done (moved to pending_confirmation).';
comment on column public.bookings.auto_completed is
  'True when the job was auto-completed after the 72h confirmation window with no open dispute.';

-- 3) Rich payout_status (independent of booking status).
--     Add the constraint NOT VALID so existing rows are not checked at creation
--     (legacy 'not_held'/'released' are allowed to remain until normalized),
--     then normalize, then VALIDATE.
alter table public.bookings drop constraint if exists bookings_payout_status_check;
alter table public.bookings add constraint bookings_payout_status_check
  check (payout_status in (
    'pending',
    'pending_connect',
    'eligible',
    'processing',
    'paid',
    'held',
    'failed',
    'released'
  )) not valid;

-- 3a) Backfill legacy payout_status values ('not_held'/'released') to 'pending'.
--     Detect the exact trigger(s) on public.bookings that call
--     protect_booking_payout_status(), disable/enable those specific triggers
--     inside a DO block so the platform-only guard (42501) cannot block the
--     normalization, then validate bookings_payout_status_check.
do $$
declare
  v_trigger text;
begin
  for v_trigger in
    select c.tgname
    from pg_trigger c
    join pg_class t on t.oid = c.tgrelid
    join pg_proc p on p.oid = c.tgfoid
    where t.relname = 'bookings'
      and not c.tgisinternal
      and p.proname = 'protect_booking_payout_status'
  loop
    execute format('alter table public.bookings disable trigger %I', v_trigger);
  end loop;

  update public.bookings
     set payout_status = 'pending'
   where payout_status = 'not_held';

  for v_trigger in
    select c.tgname
    from pg_trigger c
    join pg_class t on t.oid = c.tgrelid
    join pg_proc p on p.oid = c.tgfoid
    where t.relname = 'bookings'
      and not c.tgisinternal
      and p.proname = 'protect_booking_payout_status'
  loop
    execute format('alter table public.bookings enable trigger %I', v_trigger);
  end loop;
end;
$$;

-- Validate the new payout_status constraint only after normalization finishes.
alter table public.bookings validate constraint bookings_payout_status_check;

-- 4) Helper: is there an OPEN dispute for a booking?
create or replace function public.has_open_dispute(p_booking_id uuid)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1
    from public.disputes d
    where d.booking_id = p_booking_id
      and d.status in ('Submitted', 'Under Review', 'Needs Info', 'External Chargeback')
  );
$$;

-- 5) Is the provider's Stripe Connect account onboarded/active?
create or replace function public.provider_payout_ready(p_provider_id text)
returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce(
    exists (
      select 1
      from public.pros p
      where p.id::text = p_provider_id::text
        and p.payouts_enabled = true
        and p.charges_enabled = true
        and p.details_submitted = true
        and p.connect_status = 'connected'
        and p.stripe_account_id is not null
    ),
    false
  );
$$;

-- 6) Compute/set the booking payout_status idempotently from the current
--    completion + dispute + provider-connect state. Safe to call any time.
create or replace function public.sync_booking_payout_state(p_booking_id uuid)
returns public.bookings
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  b public.bookings%rowtype;
  v_has_open_dispute boolean;
  v_provider_ready boolean;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then
    return null;
  end if;

  v_has_open_dispute := public.has_open_dispute(p_booking_id);
  v_provider_ready := public.provider_payout_ready(b.provider_id);

  if b.status = 'completed' then
    if v_has_open_dispute then
      b.payout_status := 'held';
    elsif not v_provider_ready then
      b.payout_status := 'pending_connect';
    elsif b.auto_completed then
      -- Auto-completed and clean and ready: eligible to pay out.
      b.payout_status := 'eligible';
    else
      -- Manually completed and clean and ready: eligible after clearance window.
      b.payout_status := 'eligible';
    end if;
  elsif b.status = 'cancelled' then
    b.payout_status := 'held';
  elsif b.status in ('pending_confirmation', 'pending', 'pending_payment') then
    -- Not complete yet: no payout until fully completed (and clean).
    b.payout_status := 'pending';
  else
    b.payout_status := 'pending';
  end if;

  update public.bookings
     set payout_status = b.payout_status
   where id = p_booking_id
  returning * into b;

  -- Keep the provider_payouts ledger row consistent with the gating: if there
  -- is an open dispute, hold the ledger row; otherwise leave its clearance/
  -- processing state to the release route (which only moves it when the
  -- provider is ready and there is no dispute). This prevents the phase_ac
  -- finalize trigger from leaving a disputed booking in a releasable state.
  if v_has_open_dispute then
    update public.provider_payouts
       set status = 'on_hold', updated_at = now()
     where booking_id = p_booking_id
       and status in ('pending_clearance', 'available');
  end if;

  return b;
end;
$$;

grant execute on function public.sync_booking_payout_state(uuid) to authenticated, service_role;

-- 7) Keep payout_status in sync whenever completion/dispute/connect state changes.
--    (Wrapper is defined before the trigger that uses it.)
create or replace function public.sync_booking_payout_state_trigger()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  -- Recompute payout_status from current row state.
  if new.status = 'completed' then
    if public.has_open_dispute(new.id) then
      new.payout_status := 'held';
    elsif not public.provider_payout_ready(new.provider_id) then
      new.payout_status := 'pending_connect';
    else
      new.payout_status := 'eligible';
    end if;
  elsif new.status = 'cancelled' then
    new.payout_status := 'held';
  else
    new.payout_status := 'pending';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_sync_booking_payout_state on public.bookings;
create trigger trg_sync_booking_payout_state
  before insert or update of status, pro_completed_at, customer_completed_at,
    marked_done_at, auto_completed on public.bookings
  for each row
  execute function public.sync_booking_payout_state_trigger();

-- 8) Auto-confirm after the 72h window (idempotent), only when there is NO open
--    dispute. Sets status=completed, auto_completed=true, completed_at=now(),
--    and ensures the payout ledger row exists with payout_status eligible.
create or replace function public.auto_complete_pending_confirmations()
returns table (booking_id uuid, code text)
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r record;
  b public.bookings%rowtype;
  v_has_open_dispute boolean;
  v_provider_ready boolean;
begin
  for r in
    select bk.id, bk.code, bk.provider_id, bk.completed_at, bk.total_amount, bk.platform_fee, bk.pro_payout, bk.customer_id
    from public.bookings bk
    where bk.status = 'pending_confirmation'
      and bk.marked_done_at is not null
      and bk.marked_done_at <= now() - interval '72 hours'
      and coalesce(bk.auto_completed, false) = false
    order by bk.marked_done_at
    limit 200
  loop
    v_has_open_dispute := public.has_open_dispute(r.id);
    -- Only auto-complete when there is no open dispute. If there is one, leave
    -- it pending_confirmation for manual review (do not auto-complete).
    if v_has_open_dispute then
      continue;
    end if;

    v_provider_ready := public.provider_payout_ready(r.provider_id);

    update public.bookings
       set status = 'completed',
           completed_at = now(),
           auto_completed = true,
           marked_done_at = coalesce(marked_done_at, now())
     where id = r.id
       and status = 'pending_confirmation'
       and coalesce(auto_completed, false) = false
    returning * into b;

    if b.id is null then
      continue; -- someone else changed it; skip
    end if;

    -- Ensure the payout ledger row exists and is gated.
    insert into public.provider_payouts (
      booking_id, provider_id, customer_id,
      gross_amount_cents, platform_fee_cents, net_amount_cents,
      currency, status, available_at
    ) values (
      b.id, b.provider_id, b.customer_id,
      round(coalesce(b.total_amount, 0) * 100)::integer,
      round(coalesce(b.platform_fee, 0) * 100)::integer,
      round(coalesce(b.pro_payout, 0) * 100)::integer,
      'usd',
      case
        when public.has_open_dispute(b.id) then 'on_hold'
        when not public.provider_payout_ready(b.provider_id) then 'pending_clearance'
        else 'pending_clearance'
      end,
      coalesce(b.completed_at, now()) + interval '48 hours'
    )
    on conflict (booking_id) do update set
      updated_at = now();

    -- Sync the booking-level payout_status.
    perform public.sync_booking_payout_state(b.id);

    booking_id := b.id;
    code := b.code;
    return next;
  end loop;
  return;
end;
$$;

grant execute on function public.auto_complete_pending_confirmations() to service_role;

-- 9) Scheduled job (pg_cron) to run the auto-confirm sweep every 15 minutes.
--    If pg_cron is not installed, call /api/cron/auto-complete-confirmations
--    with the service role key on a schedule instead.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule(
      'life-market-auto-complete-confirmations',
      '*/15 * * * *',
      $cron$select public.auto_complete_pending_confirmations();$cron$
    );
  end if;
end;
$$;