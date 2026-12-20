-- Apply after phase_r_booking_holds.sql.
begin;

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

  if tg_op = 'UPDATE' then
    if old.status = 'pending_payment' and new.status = 'confirmed'
      and old.hold_expires_at is not null and old.payment_status in ('pending', 'paid')
      and new.payment_status = 'paid'
      and new.provider_id is not distinct from old.provider_id
      and slot_date is not distinct from coalesce(old.accepted_date, old.preferred_date)
      and slot is not distinct from coalesce(old.accepted_time_slot, old.preferred_time_slot) then
      return new;
    end if;
  end if;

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

commit;
