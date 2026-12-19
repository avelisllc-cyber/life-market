-- Apply after phase_m_admin_controls.sql.
-- Match admin_console_enhancement.sql if its audit table is missing.
create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  target_type text not null,
  target_id text not null,
  old_value jsonb,
  new_value jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_admin_audit_log_admin on public.admin_audit_log (admin_user_id);
create index if not exists idx_admin_audit_log_target on public.admin_audit_log (target_type, target_id);
create index if not exists idx_admin_audit_log_created on public.admin_audit_log (created_at desc);
alter table public.admin_audit_log enable row level security;
revoke all on public.admin_audit_log from public, anon, authenticated;
grant select, insert on public.admin_audit_log to authenticated, service_role;
drop policy if exists "Admins read audit log" on public.admin_audit_log;
create policy "Admins read audit log" on public.admin_audit_log for select to authenticated
  using (public.is_life_market_admin());
drop policy if exists "Admins insert audit log" on public.admin_audit_log;
create policy "Admins insert audit log" on public.admin_audit_log for insert to authenticated
  with check (public.is_life_market_admin() and admin_user_id = auth.uid());

alter table public.bookings
  add column if not exists payout_status text not null default 'not_held',
  add column if not exists dispute_status text
    check (dispute_status in ('none', 'opened', 'resolved', 'refunded')),
  add column if not exists refunded_amount numeric(10,2) not null default 0;
alter table public.bookings drop constraint if exists bookings_payout_status_check;
alter table public.bookings add constraint bookings_payout_status_check
  check (payout_status in ('not_held', 'held', 'released'));

alter table public.admin_audit_log drop constraint if exists admin_audit_log_target_type_check;
alter table public.admin_audit_log add constraint admin_audit_log_target_type_check
  check (target_type in ('pro', 'commission_setting', 'booking'));

create table if not exists public.admin_booking_refunds (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id),
  admin_user_id uuid not null references auth.users(id),
  action text not null check (action in ('full_refund', 'partial_refund')),
  amount_cents integer check (amount_cents > 0),
  payment_intent_id text not null,
  stripe_refund_id text,
  state text not null default 'pending' check (state in ('pending', 'succeeded', 'failed')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((action = 'full_refund' and amount_cents is null) or (action = 'partial_refund' and amount_cents is not null))
);
create unique index if not exists admin_booking_one_pending_refund
  on public.admin_booking_refunds (booking_id) where state = 'pending';
alter table public.admin_booking_refunds enable row level security;
revoke all on public.admin_booking_refunds from public, anon, authenticated;
grant select on public.admin_booking_refunds to authenticated;
drop policy if exists "Admins read booking refunds" on public.admin_booking_refunds;
create policy "Admins read booking refunds" on public.admin_booking_refunds for select to authenticated
  using (public.is_life_market_admin());
grant select, insert, update on public.admin_booking_refunds to service_role;
grant select, update on public.bookings to service_role;

create or replace function public.protect_booking_payout_status()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user <> 'service_role' and not public.is_life_market_admin() then
    if (tg_op = 'INSERT' and (new.payout_status <> 'not_held' or coalesce(new.refunded_amount, 0) <> 0))
      or (tg_op = 'UPDATE' and (new.payout_status is distinct from old.payout_status
        or new.refunded_amount is distinct from old.refunded_amount)) then
      raise exception 'Payout and refund fields can only be changed by the platform.' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists protect_booking_payout_status on public.bookings;
create trigger protect_booking_payout_status before insert or update on public.bookings
  for each row execute function public.protect_booking_payout_status();

-- Each database-only action and its audit entry commit together.
create or replace function public.admin_booking_local_action(
  p_booking_id uuid, p_admin_id uuid, p_action text
) returns text language plpgsql set search_path = public, pg_temp as $$
declare b public.bookings%rowtype; result text;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'Booking not found.'; end if;
  if p_action in ('hold_payout', 'release_payout') then
    update public.bookings set payout_status = case p_action when 'hold_payout' then 'held' else 'released' end where id = b.id;
    result := case p_action when 'hold_payout' then 'Payout marked held' else 'Payout marked released' end || '; no funds were moved.';
  elsif p_action in ('full_refund', 'partial_refund') then
    if b.stripe_payment_intent_id is not null or b.stripe_checkout_session_id is not null
      or b.payment_mode = 'stripe_test'
      or (b.payment_mode = 'stripe' and b.payment_status is not null and b.payment_status <> 'pending')
      or (b.payment_status is not null and b.payment_status not in ('pending', 'test_completed')) then
      raise exception 'This booking may have a Stripe payment or checkout. Resolve it in Stripe before treating it as unpaid.';
    end if;
    if p_action = 'full_refund' then
      update public.bookings set status = 'cancelled', cancelled_at = now(), cancelled_by = p_admin_id where id = b.id;
      result := 'Unpaid draft cancelled; no payment was refunded.';
    else
      result := 'Partial refund recorded for unpaid draft; no payment was refunded and the booking was not cancelled.';
    end if;
  else raise exception 'Invalid booking action.';
  end if;
  insert into public.admin_audit_log (admin_user_id, action, target_type, target_id, old_value, new_value)
    values (p_admin_id, p_action, 'booking', b.id::text,
      jsonb_build_object('status', b.status, 'payment_status', b.payment_status, 'payout_status', b.payout_status, 'dispute_status', b.dispute_status),
      jsonb_build_object('message', result));
  return result;
end;
$$;

create or replace function public.audit_admin_dispute_update()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.dispute_status is distinct from old.dispute_status
    and auth.uid() is not null and public.is_life_market_admin() then
    insert into public.admin_audit_log (admin_user_id, action, target_type, target_id, old_value, new_value)
      values (auth.uid(), 'dispute_updated', 'booking', new.id::text,
        jsonb_build_object('dispute_status', old.dispute_status),
        jsonb_build_object('dispute_status', new.dispute_status));
  end if;
  return new;
end;
$$;
revoke all on function public.audit_admin_dispute_update() from public, anon, authenticated;
drop trigger if exists audit_admin_dispute_update on public.bookings;
create trigger audit_admin_dispute_update after update of dispute_status on public.bookings
  for each row execute function public.audit_admin_dispute_update();

-- One durable pending operation per booking serializes refunds across admins and retries.
create or replace function public.start_admin_booking_refund(
  p_booking_id uuid, p_admin_id uuid, p_action text, p_amount_cents integer, p_payment_intent_id text,
  p_expected_refunded_cents bigint
) returns jsonb language plpgsql set search_path = public, pg_temp as $$
declare b public.bookings%rowtype; op public.admin_booking_refunds%rowtype;
begin
  select * into b from public.bookings where id = p_booking_id for update;
  if not found then raise exception 'Booking not found.'; end if;
  if b.stripe_payment_intent_id is distinct from p_payment_intent_id
    or b.payment_status is null or b.payment_status not in ('paid', 'captured', 'pending_customer_sign_off', 'released_to_pro') then
    raise exception 'Booking payment changed or is not refundable. Refresh and retry.';
  end if;
  select * into op from public.admin_booking_refunds where booking_id = b.id and state = 'pending';
  if found then
    if op.action is distinct from p_action or op.amount_cents is distinct from p_amount_cents then
      raise exception 'Another refund is pending for this booking. Retry that action or reconcile it first.';
    end if;
    return to_jsonb(op);
  end if;
  if round(coalesce(b.refunded_amount, 0) * 100) is distinct from p_expected_refunded_cents then
    raise exception 'Another refund changed this booking. Refresh before trying again.';
  end if;
  insert into public.admin_booking_refunds (booking_id, admin_user_id, action, amount_cents, payment_intent_id)
    values (b.id, p_admin_id, p_action, p_amount_cents, p_payment_intent_id) returning * into op;
  insert into public.admin_audit_log (admin_user_id, action, target_type, target_id, new_value)
    values (p_admin_id, 'refund_requested', 'booking', b.id::text,
      jsonb_build_object('operation_id', op.id, 'action', p_action, 'amount_cents', p_amount_cents));
  return to_jsonb(op);
end;
$$;

create or replace function public.finish_admin_booking_refund(
  p_operation_id uuid, p_payment_intent_id text, p_refund_id text, p_state text, p_refunded_cents integer
) returns text language plpgsql set search_path = public, pg_temp as $$
declare op public.admin_booking_refunds%rowtype; b public.bookings%rowtype;
begin
  select * into op from public.admin_booking_refunds where id = p_operation_id for update;
  if not found or op.payment_intent_id is distinct from p_payment_intent_id then
    raise exception 'Refund operation does not match the payment.';
  end if;
  if op.state = 'failed' or (op.state = 'succeeded' and p_state <> 'failed') then return op.state; end if;
  if p_state not in ('pending', 'succeeded', 'failed') then raise exception 'Invalid refund state.'; end if;
  if op.stripe_refund_id is not null and op.stripe_refund_id is distinct from p_refund_id then
    raise exception 'Refund ID does not match the pending operation.';
  end if;
  if p_state = 'succeeded' or (p_state = 'failed' and op.state = 'succeeded') then
    select * into b from public.bookings where id = op.booking_id for update;
    if b.stripe_payment_intent_id is distinct from p_payment_intent_id
      or p_refunded_cents is null or p_refunded_cents < 0
      or p_refunded_cents > round(b.total_amount * 100) then
      raise exception 'Refund total does not match the booking.';
    end if;
    update public.bookings set refunded_amount = p_refunded_cents / 100.0,
      payment_status = case when p_refunded_cents = round(b.total_amount * 100) then 'refunded'
        when payment_status = 'refunded' then 'paid' else payment_status end,
      refunded_at = case when p_refunded_cents = round(b.total_amount * 100) then now() else null end
      where id = b.id;
  end if;
  update public.admin_booking_refunds set state = p_state, stripe_refund_id = p_refund_id, updated_at = now() where id = op.id;
  if p_state <> 'pending' then
    insert into public.admin_audit_log (admin_user_id, action, target_type, target_id, new_value)
      values (op.admin_user_id, 'refund_' || p_state, 'booking', op.booking_id::text,
        jsonb_build_object('operation_id', op.id, 'stripe_refund_id', p_refund_id, 'refunded_cents', p_refunded_cents));
  end if;
  return p_state;
end;
$$;

revoke all on function public.admin_booking_local_action(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.start_admin_booking_refund(uuid, uuid, text, integer, text, bigint) from public, anon, authenticated;
revoke all on function public.finish_admin_booking_refund(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.admin_booking_local_action(uuid, uuid, text) to service_role;
grant execute on function public.start_admin_booking_refund(uuid, uuid, text, integer, text, bigint) to service_role;
grant execute on function public.finish_admin_booking_refund(uuid, text, text, text, integer) to service_role;
