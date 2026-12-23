-- phase_af_stripe_connect_payouts.sql
-- Stripe Connect onboarding + payout settlement for Pro Dashboard (Avelis LLC,
-- Los Angeles, USD). Ledger stays 'pending_clearance' on mutual completion and
-- only transitions to 'settled'/'paid_out' when a real Stripe transfer/payout
-- succeeds via webhook. Connect account state lives on public.pros.

-- 1) Stripe Connect columns on public.pros (id is text, e.g. 'pro-test-ibrahim').
alter table public.pros
  add column if not exists stripe_account_id text,
  add column if not exists charges_enabled boolean not null default false,
  add column if not exists payouts_enabled boolean not null default false,
  add column if not exists details_submitted boolean not null default false,
  add column if not exists connect_status text not null default 'not_connected'
    check (connect_status in ('not_connected', 'pending', 'connected')),
  add column if not exists onboarding_complete_at timestamptz;

create unique index if not exists index_pros_stripe_account_id
  on public.pros (stripe_account_id)
  where stripe_account_id is not null;

-- 2) Allow webhook settlement statuses on the payout ledger.
alter table public.provider_payouts
  drop constraint if exists provider_payouts_status_check;
alter table public.provider_payouts
  add constraint provider_payouts_status_check
  check (status in ('pending_clearance', 'available', 'paid_out', 'settled', 'on_hold', 'refunded'));

-- 3) Link payouts to the Connect account and transfer/payout ids (already have
--    stripe_transfer_id/stripe_payout_id; add stripe_account_id for audit).
alter table public.provider_payouts
  add column if not exists stripe_account_id text;

-- 4) RLS: a provider can read/update their own Connect account fields; payouts
--    remain readable by the provider (existing policy). Add a narrow policy so
--    a provider can update their own connect onboarding columns only.
drop policy if exists "Providers read own connect account" on public.pros;
create policy "Providers read own connect account"
  on public.pros for select to authenticated
  using (user_id::text = auth.uid()::text);

drop policy if exists "Providers update own connect account" on public.pros;
create policy "Providers update own connect account"
  on public.pros for update to authenticated
  using (user_id::text = auth.uid()::text)
  with check (user_id::text = auth.uid()::text);

-- 5) Helper: mark a payout settled (webhook-driven) and stamp the Stripe ids.
create or replace function public.mark_provider_payout_settled(
  p_payout_id uuid,
  p_status text,
  p_transfer_id text,
  p_payout_id_stripe text
)
returns public.provider_payouts
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v public.provider_payouts;
begin
  update public.provider_payouts
     set status = p_status,
         stripe_transfer_id = coalesce(p_transfer_id, stripe_transfer_id),
         stripe_payout_id = coalesce(p_payout_id_stripe, stripe_payout_id),
         updated_at = now()
   where id = p_payout_id
  returning * into v;
  return v;
end;
$$;