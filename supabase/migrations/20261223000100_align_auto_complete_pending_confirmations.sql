-- 20261223000100_align_auto_complete_pending_confirmations.sql
-- Align public.auto_complete_pending_confirmations() signature idempotently so
-- re-applying cannot hit 42P13 ("cannot change return type of existing function")
-- when the earlier phase_ag / 20261223000000 definitions differ.
--
-- The helpers (has_open_dispute, provider_payout_ready, sync_booking_payout_state)
-- are defined in phase_ag_completion_payouts.sql which runs earlier, so they are
-- NOT re-created here and their behavior is left untouched.
--
-- Callers (app/api/cron/auto-complete-confirmations/route.ts, the pg_cron job in
-- phase_ag, and any scheduler) only consume the returned rowset as an array and
-- do not depend on specific column names, so the unified signature is
-- backward-compatible for all current callers.
--
-- Behavior preserved: 72h window from marked_done_at, only when there is NO open
-- dispute (otherwise left pending_confirmation for review), sets status=completed,
-- auto_completed=true, completed_at=now(), ensures the gated payout ledger row,
-- and syncs bookings.payout_status via the existing sync_booking_payout_state.

-- Drop any existing definition (regardless of its return columns) and recreate
-- with a single, stable signature. No caller depends on the column names, and
-- the signature matches the currently-applied 20261223000000 definition
-- (out_booking_id, out_code) so backward compatibility is preserved.
drop function if exists public.auto_complete_pending_confirmations();

create function public.auto_complete_pending_confirmations()
returns table (out_booking_id uuid, out_code text)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  r record;
  b public.bookings%rowtype;
  v_has_open_dispute boolean;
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
    -- Only auto-complete when there is NO open dispute. If there is one, leave
    -- it pending_confirmation for manual review (do not auto-complete).
    if v_has_open_dispute then
      continue;
    end if;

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

    -- Ensure the payout ledger row exists and is gated (on hold on dispute,
    -- pending_clearance otherwise; the release route only transfers when the
    -- provider Connect account is active and there is no dispute).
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
        else 'pending_clearance'
      end,
      coalesce(b.completed_at, now()) + interval '48 hours'
    )
    on conflict (booking_id) do update set
      updated_at = now();

    -- Sync the booking-level payout_status (eligible / pending_connect / held).
    perform public.sync_booking_payout_state(b.id);

    out_booking_id := b.id;
    out_code := b.code;
    return next;
  end loop;
  return;
end;
$$;

grant execute on function public.auto_complete_pending_confirmations() to service_role;