-- Apply after phase_l_checkout_commission.sql.
create table if not exists public.platform_settings (
  id integer primary key default 1 check (id = 1),
  maintenance boolean not null default false,
  announcement text not null default '' check (char_length(announcement) <= 500),
  announcement_enabled boolean not null default false,
  disabled_categories text[] not null default '{}',
  active_zips text[] not null default '{}'
);
insert into public.platform_settings (id) values (1) on conflict (id) do nothing;
alter table public.platform_settings enable row level security;
grant select on public.platform_settings to anon, authenticated;
grant update on public.platform_settings to authenticated;
drop policy if exists "Public reads platform settings" on public.platform_settings;
create policy "Public reads platform settings" on public.platform_settings for select to anon, authenticated using (true);
drop policy if exists "Admins update platform settings" on public.platform_settings;
create policy "Admins update platform settings" on public.platform_settings for update to authenticated
  using (public.is_life_market_admin()) with check (public.is_life_market_admin());

alter table public.pros drop constraint if exists pros_status_check;
alter table public.pros add constraint pros_status_check
  check (status in ('pending', 'approved', 'info_requested', 'rejected', 'suspended'));

-- A database guard also covers booking inserts made outside the web app.
create or replace function public.guard_platform_booking()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  settings public.platform_settings%rowtype;
  pro_category text;
  zip integer;
begin
  select * into strict settings from public.platform_settings where id = 1;
  if settings.maintenance then
    raise exception 'New bookings are paused for maintenance. Please try again later.' using errcode = 'LM001';
  end if;
  select category into pro_category from public.pros where id::text = new.provider_id::text and status = 'approved';
  if pro_category is null then
    raise exception 'This Pro is currently unavailable.' using errcode = 'LM001';
  end if;
  pro_category := case pro_category
    when 'deep-cleaning' then 'home-cleaning'
    when 'security-camera' then 'electrical'
    when 'smart-lock-install' then 'electrical'
    when 'handyman' then 'handyman-tv'
    when 'tv-mounting' then 'handyman-tv'
    when 'furniture-assembly' then 'handyman-tv'
    when 'junk-removal' then 'junk-yard'
    when 'yard-care' then 'junk-yard'
    when 'home-cleaning' then 'home-cleaning'
    when 'hvac' then 'hvac'
    when 'plumbing' then 'plumbing'
    when 'electrical' then 'electrical'
    when 'junk-yard' then 'junk-yard'
    else 'handyman-tv'
  end;
  if pro_category = any(settings.disabled_categories) then
    raise exception 'This service category is currently unavailable.' using errcode = 'LM001';
  end if;
  if new.customer_zip is null or new.customer_zip !~ '^[0-9]{5}$' then
    raise exception 'A supported Los Angeles ZIP code is required.' using errcode = 'LM001';
  end if;
  zip := new.customer_zip::integer;
  if not (zip between 90001 and 90089 or zip between 90094 and 90095 or zip = 90272
    or zip between 90291 and 90293 or zip between 90731 and 90732 or zip = 90744
    or zip between 91040 and 91043 or zip between 91303 and 91307 or zip = 91311
    or zip = 91316 or zip between 91324 and 91328 or zip = 91331 or zip = 91335
    or zip between 91342 and 91346 or zip = 91352 or zip = 91356
    or zip between 91364 and 91367 or zip between 91401 and 91411 or zip = 91423
    or zip = 91436 or zip between 91601 and 91607)
    or (cardinality(settings.active_zips) > 0 and not (new.customer_zip = any(settings.active_zips))) then
    raise exception 'This service ZIP code is currently unavailable.' using errcode = 'LM001';
  end if;
  return new;
end;
$$;
drop trigger if exists guard_platform_booking on public.bookings;
create trigger guard_platform_booking before insert on public.bookings
  for each row execute function public.guard_platform_booking();
