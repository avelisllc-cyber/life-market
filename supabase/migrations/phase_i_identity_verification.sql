-- Identity verification for Pro registration (provider-agnostic).
-- Files live in the private 'life-market-pro-verification' bucket under <auth uid>/...,
-- which the existing storage policies already restrict to the owner and admins.
-- verification_provider / verification_provider_ref let a third-party provider
-- (Stripe Identity, Persona, ...) be plugged in later without schema changes.

alter table public.pros
  add column if not exists identity_document_type text,
  add column if not exists identity_document_front_path text,
  add column if not exists identity_document_back_path text,
  add column if not exists identity_selfie_path text,
  add column if not exists verification_status text not null default 'pending_review',
  add column if not exists verification_provider text not null default 'manual_admin',
  add column if not exists verification_provider_ref text,
  add column if not exists verification_reviewed_at timestamptz,
  add column if not exists verification_reviewed_by uuid;

alter table public.pros drop constraint if exists pros_identity_document_type_check;
alter table public.pros add constraint pros_identity_document_type_check
  check (identity_document_type is null or identity_document_type in ('drivers_license', 'passport'));

alter table public.pros drop constraint if exists pros_verification_status_check;
alter table public.pros add constraint pros_verification_status_check
  check (verification_status in ('pending_review', 'approved', 'rejected'));

-- A driver's license needs a back image; a passport is a single image.
alter table public.pros drop constraint if exists pros_identity_document_paths_check;
alter table public.pros add constraint pros_identity_document_paths_check
  check (
    identity_document_type is null
    or (
      identity_document_front_path is not null
      and (identity_document_type <> 'drivers_license' or identity_document_back_path is not null)
    )
  ) not valid;

create index if not exists index_pros_verification_status
  on public.pros(verification_status);

-- Pros may submit documents but must not decide their own review outcome.
create or replace function public.protect_pro_identity_review()
returns trigger
language plpgsql
as $$
begin
  if public.is_life_market_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.verification_status := 'pending_review';
    new.verification_provider := 'manual_admin';
    new.verification_provider_ref := null;
    new.verification_reviewed_at := null;
    new.verification_reviewed_by := null;
  else
    new.verification_status := old.verification_status;
    new.verification_provider := old.verification_provider;
    new.verification_provider_ref := old.verification_provider_ref;
    new.verification_reviewed_at := old.verification_reviewed_at;
    new.verification_reviewed_by := old.verification_reviewed_by;
  end if;
  return new;
end;
$$;

drop trigger if exists protect_pro_identity_review on public.pros;
create trigger protect_pro_identity_review
  before insert or update on public.pros
  for each row execute function public.protect_pro_identity_review();
