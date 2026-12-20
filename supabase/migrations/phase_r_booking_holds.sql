-- Apply after phase_q_pending_payment.sql.
begin;
alter table public.bookings
  add column if not exists hold_expires_at timestamptz,
  add column if not exists checkout_parameters jsonb,
  add column if not exists checkout_started_at timestamptz,
  add column if not exists hold_cleanup_attempted_at timestamptz,
  add column if not exists hold_expiration_processing boolean not null default false;

create or replace function public.initialize_booking_hold()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user <> 'service_role' and
    (new.status = 'pending_payment' or new.checkout_parameters is not null or new.checkout_started_at is not null or new.hold_cleanup_attempted_at is not null
      or new.hold_expiration_processing or new.hold_expires_at is not null) then
    raise exception 'Booking holds can only be created by the platform.' using errcode = '42501';
  end if;
  if new.status = 'pending_payment' then
    new.hold_expires_at := now() + interval '15 minutes';
  end if;
  return new;
end;
$$;
drop trigger if exists initialize_booking_hold on public.bookings;
create trigger initialize_booking_hold before insert on public.bookings
  for each row execute function public.initialize_booking_hold();

create or replace function public.protect_booking_hold()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user <> 'service_role' and not public.is_life_market_admin()
    and row(new.hold_expires_at, new.checkout_parameters, new.checkout_started_at, new.hold_cleanup_attempted_at, new.hold_expiration_processing)
      is distinct from row(old.hold_expires_at, old.checkout_parameters, old.checkout_started_at, old.hold_cleanup_attempted_at, old.hold_expiration_processing) then
    raise exception 'Booking hold fields can only be changed by the platform.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_booking_hold on public.bookings;
create trigger protect_booking_hold before update on public.bookings
  for each row execute function public.protect_booking_hold();
create index if not exists bookings_expiring_holds
  on public.bookings (hold_expires_at)
  where status = 'pending_payment' and payment_status = 'pending';
commit;
