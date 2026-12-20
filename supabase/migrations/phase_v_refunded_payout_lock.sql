-- Apply after phase_u_partial_refund_reason.sql.
-- Serialize the refund check with the payout change.
create or replace function public.admin_booking_payout_action(
  p_booking_id uuid, p_admin_id uuid, p_action text
) returns text language plpgsql set search_path = public, pg_temp as $$
declare b public.bookings%rowtype;
begin
  if p_action not in ('hold_payout', 'release_payout') then
    raise exception 'Invalid payout action.';
  end if;
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'Booking not found.'; end if;
  if b.payment_status = 'refunded' or (
    b.total_amount is not null and b.refunded_amount is not null
    and b.total_amount >= 0 and b.refunded_amount >= b.total_amount
  ) then
    raise exception using errcode = 'P4091', message = 'Payout actions are locked because this booking is fully refunded.';
  end if;
  return public.admin_booking_local_action(p_booking_id, p_admin_id, p_action);
end;
$$;

revoke all on function public.admin_booking_payout_action(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.admin_booking_payout_action(uuid, uuid, text) to service_role;
