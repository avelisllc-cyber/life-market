-- Apply after phase_p_commission_service_read.sql.
begin;
grant select, insert, update on public.bookings to service_role;
alter table public.bookings drop constraint if exists bookings_status_check;
alter table public.bookings add constraint bookings_status_check
  check (status in ('pending', 'pending_payment', 'confirmed', 'completed', 'cancelled'));

drop index if exists public.bookings_pro_slot_unique;
create unique index bookings_pro_slot_unique
  on public.bookings (provider_id, (coalesce(accepted_date, preferred_date)),
    (coalesce(accepted_time_slot, preferred_time_slot)))
  where status in ('pending', 'pending_payment', 'confirmed') and provider_id is not null
    and coalesce(accepted_date, preferred_date) is not null
    and coalesce(accepted_time_slot, preferred_time_slot) is not null;

create or replace function public.get_pro_booked_slots(p_pro_id text, p_from date, p_to date)
returns table (pro_id text, booked_date date, time_slot text, status text)
language sql stable security definer set search_path = public as $$
  select b.provider_id::text, coalesce(b.accepted_date, b.preferred_date),
    coalesce(b.accepted_time_slot, b.preferred_time_slot), b.status
  from public.bookings b
  where b.provider_id::text = p_pro_id
    and b.status in ('pending', 'pending_payment', 'confirmed')
    and coalesce(b.accepted_date, b.preferred_date) between p_from and least(p_to, p_from + 120)
    and coalesce(b.accepted_time_slot, b.preferred_time_slot) is not null;
$$;
grant execute on function public.get_pro_booked_slots(text, date, date) to service_role;

create or replace function public.enforce_booking_availability()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  slot_date date;
  slot text;
  weekdays smallint[];
begin
  if new.provider_id is null or new.status not in ('pending', 'pending_payment', 'confirmed') then
    return new;
  end if;
  slot_date := coalesce(new.accepted_date, new.preferred_date);
  slot := coalesce(new.accepted_time_slot, new.preferred_time_slot);
  if slot_date is null or slot is null then return new; end if;
  if exists (
    select 1 from public.pro_blocked_dates d where d.pro_id = new.provider_id
      and d.blocked_date = slot_date and (d.time_slot is null or d.time_slot = slot)
  ) then
    raise exception 'pro_slot_blocked: This Pro is not available on the selected date and time.' using errcode = 'P0001';
  end if;
  select s.working_weekdays into weekdays from public.pro_availability_settings s where s.pro_id = new.provider_id;
  if weekdays is not null and not (extract(dow from slot_date)::int = any (weekdays)) then
    raise exception 'pro_slot_blocked: This Pro does not work on the selected day.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from public.bookings b where b.provider_id = new.provider_id and b.id <> new.id
      and b.status in ('pending', 'pending_payment', 'confirmed')
      and coalesce(b.accepted_date, b.preferred_date) = slot_date
      and coalesce(b.accepted_time_slot, b.preferred_time_slot) = slot
  ) then
    raise exception 'pro_slot_taken: This Pro is already booked for the selected date and time.' using errcode = '23505';
  end if;
  return new;
end;
$$;

create or replace function public.protect_pending_payment_booking()
returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
  if current_user <> 'service_role' and not public.is_life_market_admin()
    and old.status = 'pending_payment'
    and row(new.status, new.preferred_date, new.preferred_time_slot, new.accepted_date, new.accepted_time_slot)
      is distinct from row(old.status, old.preferred_date, old.preferred_time_slot, old.accepted_date, old.accepted_time_slot) then
    raise exception 'Payment must be resolved before changing this booking.' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists protect_pending_payment_booking on public.bookings;
create trigger protect_pending_payment_booking before update on public.bookings
  for each row execute function public.protect_pending_payment_booking();
commit;
