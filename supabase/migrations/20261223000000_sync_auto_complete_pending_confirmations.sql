CREATE OR REPLACE FUNCTION public.auto_complete_pending_confirmations()
 RETURNS TABLE(out_booking_id uuid, out_code text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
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
      continue;
    end if;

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

    perform public.sync_booking_payout_state(b.id);

    out_booking_id := b.id;
    out_code := b.code;
    return next;
  end loop;
  return;
end;
$function$;
