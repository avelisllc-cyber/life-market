-- Apply after phase_j_pro_availability.sql and phase_k_legal_consent.sql.
-- Fail rather than accepting payments without the race-safe slot constraint.
create unique index if not exists bookings_pro_slot_unique
  on public.bookings (provider_id, (coalesce(accepted_date, preferred_date)),
    (coalesce(accepted_time_slot, preferred_time_slot)))
  where status in ('pending', 'confirmed') and provider_id is not null
    and coalesce(accepted_date, preferred_date) is not null
    and coalesce(accepted_time_slot, preferred_time_slot) is not null;

alter table public.bookings
  add column if not exists applied_commission_rate numeric(5,4),
  add column if not exists commission_amount numeric(10,2),
  add column if not exists pro_payout_amount numeric(10,2),
  add column if not exists payment_mode text;

alter table public.bookings drop constraint if exists bookings_payment_status_check;
alter table public.bookings add constraint bookings_payment_status_check check (
  payment_status in ('pending', 'paid', 'captured', 'authorization_held',
    'pending_customer_sign_off', 'released_to_pro', 'refunded', 'test_completed')
);

alter table public.bookings drop constraint if exists bookings_payment_mode_check;
alter table public.bookings add constraint bookings_payment_mode_check check (
  payment_mode is null or payment_mode in ('stripe', 'stripe_test', 'preview')
);

drop policy if exists "Customers create their own bookings" on public.bookings;
create policy "Customers create their own bookings" on public.bookings for insert to authenticated
  with check (
    customer_id = auth.uid()
    and ((payment_status = 'pending' and (payment_mode is null or payment_mode = 'stripe'))
      or (payment_status = 'test_completed' and payment_mode = 'preview'))
  );

create or replace function public.protect_booking_checkout_fields()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user = 'service_role' or public.is_life_market_admin() then
    return new;
  end if;
  if old.payment_mode = 'stripe' and old.payment_status = 'pending'
    and old.stripe_checkout_session_id is not null
    and row(new.status, new.preferred_date, new.preferred_time_slot, new.accepted_date, new.accepted_time_slot)
      is distinct from
      row(old.status, old.preferred_date, old.preferred_time_slot, old.accepted_date, old.accepted_time_slot) then
    raise exception 'An open Stripe checkout must be resolved before changing this booking.' using errcode = '42501';
  end if;
  if row(new.applied_commission_rate, new.commission_amount, new.pro_payout_amount, new.payment_mode)
    is distinct from
    row(old.applied_commission_rate, old.commission_amount, old.pro_payout_amount, old.payment_mode) then
    raise exception 'Checkout fields can only be changed by the platform.' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists protect_booking_checkout_fields on public.bookings;
create trigger protect_booking_checkout_fields before update on public.bookings
  for each row execute function public.protect_booking_checkout_fields();
