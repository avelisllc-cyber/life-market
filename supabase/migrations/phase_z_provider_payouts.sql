-- phase_z_provider_payouts.sql
-- Mutual completion ledger + provider payout tracking.
-- No escrow terminology anywhere.

-- 1) completed_at on bookings (set when both parties confirm completion).
alter table public.bookings
  add column if not exists completed_at timestamptz;

comment on column public.bookings.completed_at is
  'Timestamp when both provider and customer confirmed job completion (status -> completed).';

-- 2) provider_payouts ledger table (one row per completed booking).
create table if not exists public.provider_payouts (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  provider_id text not null references public.pros(id) on delete cascade,
  customer_id uuid not null references auth.users(id) on delete cascade,
  gross_amount_cents integer not null default 0,
  platform_fee_cents integer not null default 0,
  net_amount_cents integer not null default 0,
  currency text not null default 'usd',
  status text not null default 'pending_clearance'
    check (status in ('pending_clearance', 'available', 'paid_out', 'on_hold', 'refunded')),
  available_at timestamptz not null default (now() + interval '48 hours'),
  stripe_transfer_id text,
  stripe_payout_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_id)
);

comment on table public.provider_payouts is
  'Per-booking payout ledger for providers. Created automatically when a booking reaches mutual completion.';
comment on column public.provider_payouts.gross_amount_cents is 'Customer-paid total for the booking, in cents.';
comment on column public.provider_payouts.platform_fee_cents is 'Platform commission for the booking, in cents.';
comment on column public.provider_payouts.net_amount_cents is 'Amount payable to the provider (gross - platform fee - stripe fee), in cents.';
comment on column public.provider_payouts.available_at is 'Earliest time the payout becomes available for transfer (default 48 hours after completion).';

create index if not exists index_provider_payouts_provider_id
  on public.provider_payouts(provider_id);
create index if not exists index_provider_payouts_booking_id
  on public.provider_payouts(booking_id);
create index if not exists index_provider_payouts_status_available
  on public.provider_payouts(status, available_at)
  where status = 'pending_clearance';

-- 3) RLS.
alter table public.provider_payouts enable row level security;
alter table public.provider_payouts force row level security;

drop policy if exists "Providers read their own payouts" on public.provider_payouts;
create policy "Providers read their own payouts"
  on public.provider_payouts for select to authenticated
  using (
    exists (
      select 1 from public.pros
      where pros.id::text = provider_payouts.provider_id::text
        and pros.user_id::text = auth.uid()::text
    )
  );

drop policy if exists "Customers read payouts for their own bookings" on public.provider_payouts;
create policy "Customers read payouts for their own bookings"
  on public.provider_payouts for select to authenticated
  using (
    provider_payouts.customer_id::text = auth.uid()::text
  );

drop policy if exists "Admins read all payouts" on public.provider_payouts;
create policy "Admins read all payouts"
  on public.provider_payouts for select to authenticated
  using (public.is_life_market_admin());

drop policy if exists "Service role manages payouts" on public.provider_payouts;
create policy "Service role manages payouts"
  on provider_payouts for all to authenticated
  using (false)
  with check (false);

grant select on public.provider_payouts to authenticated;
grant insert, update on public.provider_payouts to authenticated;

-- 4) Auto-create payout ledger row when a booking reaches mutual completion.
--    Idempotent: one row per booking (unique booking_id).
create or replace function public.ensure_provider_payout_ledger()
returns trigger language plpgsql as $$
declare
  v_gross_cents integer;
  v_fee_cents integer;
  v_net_cents integer;
begin
  -- Only act when both completion timestamps are present and status is completed.
  if new.pro_completed_at is null
     or new.customer_completed_at is null
     or new.status <> 'completed' then
    return new;
  end if;

  v_gross_cents := round(coalesce(new.total_amount, 0) * 100)::integer;
  v_fee_cents := round(coalesce(new.platform_fee, 0) * 100)::integer;
  v_net_cents := round(coalesce(new.pro_payout, 0) * 100)::integer;

  insert into public.provider_payouts (
    booking_id,
    provider_id,
    customer_id,
    gross_amount_cents,
    platform_fee_cents,
    net_amount_cents,
    currency,
    status,
    available_at
  ) values (
    new.id,
    new.provider_id,
    new.customer_id,
    v_gross_cents,
    v_fee_cents,
    v_net_cents,
    'usd',
    'pending_clearance',
    new.completed_at + interval '48 hours'
  )
  on conflict (booking_id) do update set
    updated_at = now();

  return new;
end;
$$;

drop trigger if exists trg_ensure_provider_payout_ledger on public.bookings;
create trigger trg_ensure_provider_payout_ledger
  after update of pro_completed_at, customer_completed_at, status
  on public.bookings
  for each row
  when (
    new.pro_completed_at is not null
    and new.customer_completed_at is not null
    and new.status = 'completed'
  )
  execute function public.ensure_provider_payout_ledger();

grant execute on function public.ensure_provider_payout_ledger to authenticated;
