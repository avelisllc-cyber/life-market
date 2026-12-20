-- Apply after phase_t_admin_booking_service_read.sql.
alter table public.admin_booking_refunds add column if not exists reason text;

-- Preserve the original reason when retrying a pending operation.
create or replace function public.start_admin_partial_refund(
  p_booking_id uuid, p_admin_id uuid, p_amount_cents integer, p_payment_intent_id text,
  p_expected_refunded_cents bigint, p_reason text
) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare
  pending_id uuid;
  pending_reason text;
  operation jsonb;
  normalized_reason text := nullif(btrim(p_reason), '');
begin
  if length(normalized_reason) > 500 then raise exception 'Refund reason exceeds 500 characters.'; end if;
  perform 1 from public.bookings where id = p_booking_id for update;
  select id, reason into pending_id, pending_reason
    from public.admin_booking_refunds where booking_id = p_booking_id and state = 'pending';
  operation := public.start_admin_booking_refund(
    p_booking_id, p_admin_id, 'partial_refund', p_amount_cents, p_payment_intent_id, p_expected_refunded_cents
  );
  if pending_id is not null then
    if pending_reason is distinct from normalized_reason then
      raise exception 'The pending refund reason cannot be changed. Refresh and retry.';
    end if;
  else
    update public.admin_booking_refunds set reason = normalized_reason
      where id = (operation->>'id')::uuid;
  end if;
  return operation || jsonb_build_object('reason', normalized_reason);
end;
$$;

revoke all on function public.start_admin_partial_refund(uuid, uuid, integer, text, bigint, text) from public, anon, authenticated;
grant execute on function public.start_admin_partial_refund(uuid, uuid, integer, text, bigint, text) to service_role;
