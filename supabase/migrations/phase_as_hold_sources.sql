-- phase_as_hold_sources.sql
-- Remembers which internet connection made an unpaid booking hold, so one
-- person with several accounts cannot block a Pro's calendar (REVIEW.md item
-- 14). Only a one-way code of the address is stored, never the address, and only
-- the server can read or add rows.
--
-- This file only adds an object, so the current site keeps working.
-- Run it BEFORE deploying the code that uses it. Until then the new code lets
-- bookings through without the connection limit.
-- No table data is changed or deleted.
-- Rollback: supabase/rollback/phase_as_rollback.sql

begin;

create table if not exists public.booking_hold_sources (
  booking_id uuid not null references public.bookings(id) on delete cascade,
  network_hash text not null,
  created_at timestamptz not null default now(),
  primary key (booking_id, network_hash)
);

create index if not exists booking_hold_sources_network
  on public.booking_hold_sources (network_hash, created_at);

-- No policy: the browser sees no rows even if a grant is added by mistake.
alter table public.booking_hold_sources enable row level security;
revoke all on public.booking_hold_sources from public, anon, authenticated, service_role;
grant select, insert on public.booking_hold_sources to service_role;

notify pgrst, 'reload schema';

commit;
