-- Pro availability calendar: public booked-slot lookup, Pro-managed blocked dates /
-- working weekdays, and database-level double-booking protection.
-- Apply after phase_e_schema_rls.sql (needs public.bookings, public.pros, is_life_market_admin()).

-- 1. Pro-managed availability -------------------------------------------------

create table if not exists public.pro_blocked_dates (
  id uuid primary key default gen_random_uuid(),
  pro_id text not null references public.pros(id) on delete cascade,
  blocked_date date not null,
  time_slot text check (time_slot is null or time_slot in ('morning', 'afternoon', 'evening')),
  created_at timestamptz not null default now()
);

-- time_slot null means the whole day is blocked.
create unique index if not exists pro_blocked_dates_unique
  on public.pro_blocked_dates (pro_id, blocked_date, coalesce(time_slot, 'all'));

create table if not exists public.pro_availability_settings (
  pro_id text primary key references public.pros(id) on delete cascade,
  -- 0 = Sunday ... 6 = Saturday
  working_weekdays smallint[] not null default '{0,1,2,3,4,5,6}',
  updated_at timestamptz not null default now()
);

alter table public.pro_blocked_dates enable row level security;
alter table public.pro_availability_settings enable row level security;

grant select on public.pro_blocked_dates, public.pro_availability_settings to anon, authenticated;
grant insert, update, delete on public.pro_blocked_dates, public.pro_availability_settings to authenticated;

-- Availability is public: it contains no customer data.
drop policy if exists "Anyone can read blocked dates" on public.pro_blocked_dates;
create policy "Anyone can read blocked dates"
  on public.pro_blocked_dates for select to anon, authenticated using (true);
drop policy if exists "Pros manage their blocked dates" on public.pro_blocked_dates;
create policy "Pros manage their blocked dates"
  on public.pro_blocked_dates for all to authenticated
  using (
    exists (select 1 from public.pros p where p.id = pro_blocked_dates.pro_id and p.user_id::text = auth.uid()::text)
    or public.is_life_market_admin()
  )
  with check (
    exists (select 1 from public.pros p where p.id = pro_blocked_dates.pro_id and p.user_id::text = auth.uid()::text)
    or public.is_life_market_admin()
  );

drop policy if exists "Anyone can read availability settings" on public.pro_availability_settings;
create policy "Anyone can read availability settings"
  on public.pro_availability_settings for select to anon, authenticated using (true);
drop policy if exists "Pros manage their availability settings" on public.pro_availability_settings;
create policy "Pros manage their availability settings"
  on public.pro_availability_settings for all to authenticated
  using (
    exists (select 1 from public.pros p where p.id = pro_availability_settings.pro_id and p.user_id::text = auth.uid()::text)
    or public.is_life_market_admin()
  )
  with check (
    exists (select 1 from public.pros p where p.id = pro_availability_settings.pro_id and p.user_id::text = auth.uid()::text)
    or public.is_life_market_admin()
  );

-- 2. Public booked-slot lookup (no customer details) -------------------------

create or replace function public.get_pro_booked_slots(p_pro_id text, p_from date, p_to date)
returns table (pro_id text, booked_date date, time_slot text, status text)
language sql
stable
security definer
set search_path = public
as $$
  select
    b.provider_id::text,
    coalesce(b.accepted_date, b.preferred_date),
    coalesce(b.accepted_time_slot, b.preferred_time_slot),
    b.status
  from public.bookings b
  where b.provider_id::text = p_pro_id
    and b.status in ('pending', 'confirmed')
    and coalesce(b.accepted_date, b.preferred_date) between p_from and least(p_to, p_from + 120)
    and coalesce(b.accepted_time_slot, b.preferred_time_slot) is not null;
$$;

revoke all on function public.get_pro_booked_slots(text, date, date) from public;
grant execute on function public.get_pro_booked_slots(text, date, date) to anon, authenticated;

-- 3. Double-booking protection ------------------------------------------------

-- Race-safe guarantee: one active booking per Pro, date, and time slot.
do $$
begin
  create unique index if not exists bookings_pro_slot_unique
    on public.bookings (
      provider_id,
      (coalesce(accepted_date, preferred_date)),
      (coalesce(accepted_time_slot, preferred_time_slot))
    )
    where status in ('pending', 'confirmed')
      and provider_id is not null
      and coalesce(accepted_date, preferred_date) is not null
      and coalesce(accepted_time_slot, preferred_time_slot) is not null;
exception when unique_violation then
  raise warning 'bookings_pro_slot_unique was not created: existing active bookings already share a Pro/date/slot. Resolve the duplicates and re-run this migration.';
end $$;

-- Friendly errors plus blocked-date / working-day enforcement.
create or replace function public.enforce_booking_availability()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  slot_date date;
  slot text;
  weekdays smallint[];
begin
  if new.provider_id is null or new.status not in ('pending', 'confirmed') then
    return new;
  end if;
  slot_date := coalesce(new.accepted_date, new.preferred_date);
  slot := coalesce(new.accepted_time_slot, new.preferred_time_slot);
  if slot_date is null or slot is null then
    return new;
  end if;

  if exists (
    select 1 from public.pro_blocked_dates d
    where d.pro_id = new.provider_id
      and d.blocked_date = slot_date
      and (d.time_slot is null or d.time_slot = slot)
  ) then
    raise exception 'pro_slot_blocked: This Pro is not available on the selected date and time.'
      using errcode = 'P0001';
  end if;

  select s.working_weekdays into weekdays
  from public.pro_availability_settings s
  where s.pro_id = new.provider_id;
  if weekdays is not null and not (extract(dow from slot_date)::int = any (weekdays)) then
    raise exception 'pro_slot_blocked: This Pro does not work on the selected day.'
      using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.bookings b
    where b.provider_id = new.provider_id
      and b.id <> new.id
      and b.status in ('pending', 'confirmed')
      and coalesce(b.accepted_date, b.preferred_date) = slot_date
      and coalesce(b.accepted_time_slot, b.preferred_time_slot) = slot
  ) then
    raise exception 'pro_slot_taken: This Pro is already booked for the selected date and time.'
      using errcode = '23505';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_booking_availability on public.bookings;
create trigger enforce_booking_availability
  before insert or update of status, provider_id, preferred_date, preferred_time_slot, accepted_date, accepted_time_slot
  on public.bookings
  for each row execute function public.enforce_booking_availability();
