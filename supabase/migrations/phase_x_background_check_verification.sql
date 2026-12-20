-- Apply after phase_w_dispute_center.sql.
begin;

-- Phase W's legacy date trigger is not authoritative and must not run again.
drop trigger if exists pros_record_background_check_date on public.pros;
drop function if exists public.record_pro_background_check_date();

-- Legacy values were not protected from Pro edits; do not promote them to completed.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'pros'
      and column_name = 'background_check_checked_at'
  ) then
    update public.pros
    set background_check_status = 'not_documented'
    where background_check_status is null
       or background_check_status not in ('not_documented', 'pending');
  end if;
end;
$$;

alter table public.pros
  add column if not exists background_check_status text,
  add column if not exists background_check_checked_at timestamptz,
  add column if not exists background_check_provider text;

alter table public.pros
  alter column background_check_status set default 'not_documented',
  alter column background_check_status set not null;

alter table public.pros drop constraint if exists pros_background_check_status_check;
alter table public.pros add constraint pros_background_check_status_check
  check (background_check_status in ('not_documented', 'pending', 'completed'));

create index if not exists index_pros_background_check_status
  on public.pros(background_check_status);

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
    new.background_check_status := 'not_documented';
    new.background_check_checked_at := null;
    new.background_check_provider := null;
  else
    new.verification_status := old.verification_status;
    new.verification_provider := old.verification_provider;
    new.verification_provider_ref := old.verification_provider_ref;
    new.verification_reviewed_at := old.verification_reviewed_at;
    new.verification_reviewed_by := old.verification_reviewed_by;
    new.background_check_status := old.background_check_status;
    new.background_check_checked_at := old.background_check_checked_at;
    new.background_check_provider := old.background_check_provider;
  end if;
  return new;
end;
$$;

commit;
