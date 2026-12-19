-- Apply after phase_e_schema_rls.sql and phase_f_admin_email_access.sql.
create extension if not exists pgcrypto;

create table if not exists public.admin_commission_settings (
  id uuid primary key default gen_random_uuid(),
  tier text not null unique check (tier in ('Bronze', 'Silver', 'Gold')),
  commission_rate numeric(5,4) not null default 0.18,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

insert into public.admin_commission_settings (tier, commission_rate)
values
  ('Bronze', 0.18),
  ('Silver', 0.16),
  ('Gold', 0.15)
on conflict (tier) do nothing;

alter table public.admin_commission_settings enable row level security;

drop policy if exists "Admins manage commission settings"
  on public.admin_commission_settings;
create policy "Admins manage commission settings"
  on public.admin_commission_settings for all to authenticated
  using (public.is_life_market_admin())
  with check (public.is_life_market_admin());

grant select, insert, update
  on public.admin_commission_settings to authenticated;
