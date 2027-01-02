-- phase_am_server_only_reviews.sql
-- Reviews are written only by the server (/api/bookings/review), which checks
-- that the caller is the customer of a completed and paid booking.
-- 1) The browser can no longer add, change or delete rows in public.reviews.
-- 2) A booking can have only one review.
-- 3) The browser can no longer change the rating or review text on a booking.
--
-- Deploy the new app code first, then run this file.
-- Run after phase_aj_server_grants_lock_providers.sql. No table data is changed
-- or deleted.
-- Rollback: supabase/rollback/phase_am_rollback.sql

begin;

set local search_path = public, pg_temp;

do $$
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Run phase_ai_lock_permissions.sql first.';
  end if;
  if not has_table_privilege('service_role', 'public.reviews', 'insert') then
    raise exception 'Run phase_aj_server_grants_lock_providers.sql first.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 1) No review writes from the browser
-- ---------------------------------------------------------------------------
do $$
declare
  item record;
begin
  -- Every right removed here is saved, so the rollback returns only those.
  for item in
    select role_name, privilege
    from unnest(array['anon', 'authenticated']) as role_name
    cross join unnest(array['insert', 'update', 'delete', 'truncate']) as privilege
  loop
    if has_table_privilege(item.role_name, 'public.reviews', item.privilege) then
      insert into security_backup.restore_steps (phase, statement)
      values ('phase_am', format('grant %s on public.reviews to %s', item.privilege, item.role_name));
      execute format('revoke %s on public.reviews from public, %s', item.privilege, item.role_name);
    end if;
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 2) One review per booking
-- ---------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1
    from pg_index i
    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
    where i.indrelid = 'public.reviews'::regclass
      and i.indisunique and i.indnkeyatts = 1 and i.indpred is null
      and a.attname = 'booking_id'
  ) then
    -- Fails, and changes nothing, if a booking already has two reviews.
    create unique index reviews_one_per_booking on public.reviews (booking_id);
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_am', 'drop index public.reviews_one_per_booking');
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 3) The copy of the review on the booking
-- ---------------------------------------------------------------------------
create or replace function public.keep_booking_review()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('anon', 'authenticated') then
    new.customer_rating := old.customer_rating;
    new.customer_review := old.customer_review;
  end if;
  return new;
end;
$$;

revoke all on function public.keep_booking_review() from public, anon, authenticated;

do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgrelid = 'public.bookings'::regclass and tgname = 'keep_booking_review'
  ) then
    create trigger keep_booking_review before update on public.bookings
      for each row execute function public.keep_booking_review();
    insert into security_backup.restore_steps (phase, statement)
    values
      ('phase_am', 'drop trigger keep_booking_review on public.bookings'),
      ('phase_am', 'drop function public.keep_booking_review()');
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;

-- Every value below should be: false, false, false, true.
select
  has_table_privilege('authenticated', 'public.reviews', 'insert') as browser_can_add,
  has_table_privilege('authenticated', 'public.reviews', 'update') as browser_can_change,
  has_table_privilege('authenticated', 'public.reviews', 'delete') as browser_can_delete,
  exists (
    select 1 from pg_trigger
    where tgrelid = 'public.bookings'::regclass and tgname = 'keep_booking_review'
  ) as booking_copy_protected;
