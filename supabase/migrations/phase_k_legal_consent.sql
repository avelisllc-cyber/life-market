alter table public.profiles
  add column if not exists legal_accepted_at timestamptz,
  add column if not exists legal_version text;

alter table public.bookings
  add column if not exists legal_accepted_at timestamptz,
  add column if not exists legal_version text;

alter table public.pros
  add column if not exists legal_accepted_at timestamptz,
  add column if not exists legal_version text,
  add column if not exists identity_consent_at timestamptz;

-- Signup consent is recorded at account creation, even when email confirmation is required.
create or replace function public.handle_life_market_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email, full_name, legal_accepted_at, legal_version)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when new.raw_user_meta_data ->> 'legal_consent_version' = '2026-12-15' then now() end,
    case when new.raw_user_meta_data ->> 'legal_consent_version' = '2026-12-15'
      then '2026-12-15' end
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;
