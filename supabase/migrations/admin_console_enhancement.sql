-- Migration for Admin Console 5-Tab Enhancement
-- Adds commission settings table, founding pro tracking, and admin audit log
-- Run after phase_e_schema_rls.sql

-- 1. Commission settings table (editable per-tier rates via admin UI)
create table if not exists public.admin_commission_settings (
  id uuid primary key default gen_random_uuid(),
  tier text not null unique check (tier in ('Bronze', 'Silver', 'Gold')),
  commission_rate numeric(5,4) not null default 0.18,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- Insert default commission rates (idempotent)
insert into public.admin_commission_settings (tier, commission_rate)
values
  ('Bronze', 0.18),
  ('Silver', 0.16),
  ('Gold', 0.15)
on conflict (tier) do nothing;

-- 2. Founding Pro tracking (60-day 0% commission promo window)
alter table public.pros
  add column if not exists founding_pro_approved_at timestamptz,
  add column if not exists founding_pro_promo_ends_at timestamptz,
  add column if not exists is_founding_pro boolean not null default false,
  add column if not exists rejection_reason text;

-- Allow 'Founding Pro' in the loyalty tier constraint
alter table public.pros drop constraint if exists pros_loyalty_tier_check;
alter table public.pros add constraint pros_loyalty_tier_check
  check (loyalty_tier in ('Bronze', 'Silver', 'Gold', 'Founding Pro'));

-- 3. Admin audit log for commission edits and pro approvals
create table if not exists public.admin_audit_log (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references auth.users(id) on delete cascade,
  action text not null,
  target_type text not null check (target_type in ('pro', 'commission_setting')),
  target_id text not null,
  old_value jsonb,
  new_value jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Indexes for audit log performance
create index if not exists idx_admin_audit_log_admin on public.admin_audit_log(admin_user_id);
create index if not exists idx_admin_audit_log_target on public.admin_audit_log(target_type, target_id);
create index if not exists idx_admin_audit_log_created on public.admin_audit_log(created_at desc);

-- Enable RLS
alter table public.admin_commission_settings enable row level security;
alter table public.admin_audit_log enable row level security;

-- RLS Policies: Admins can manage commission settings
drop policy if exists "Admins manage commission settings" on public.admin_commission_settings;
create policy "Admins manage commission settings"
  on public.admin_commission_settings for all to authenticated
  using (public.is_life_market_admin())
  with check (public.is_life_market_admin());

-- RLS Policies: Admins can read audit log entries
drop policy if exists "Admins read audit log" on public.admin_audit_log;
create policy "Admins read audit log"
  on public.admin_audit_log for select to authenticated
  using (public.is_life_market_admin());

-- RLS Policies: Admins can insert audit log entries
drop policy if exists "Admins insert audit log" on public.admin_audit_log;
create policy "Admins insert audit log"
  on public.admin_audit_log for insert to authenticated
  with check (public.is_life_market_admin());

-- Grant data manipulation permissions to authenticated users
grant select, insert, update on public.admin_commission_settings to authenticated;
grant select, insert on public.admin_audit_log to authenticated;

-- 4. Founding Pro verification photo columns on pros
alter table public.pros
  add column if not exists verification_photo_front_path text,
  add column if not exists verification_photo_back_path text,
  add column if not exists verification_selfie_path text,
  add column if not exists verification_vehicle_tool_path text;

-- 5. Add dispute/refund tracking to bookings
alter table public.bookings
  add column if not exists dispute_status text
    check (dispute_status in ('none', 'opened', 'resolved', 'refunded')),
  add column if not exists refunded_amount numeric(10,2) not null default 0;

-- 6. Optional per-booking applied commission rate (may be derived from pro tier)
alter table public.bookings
  add column if not exists applied_commission_rate numeric(5,4);
