-- Read only: one SELECT. It changes no data and no settings.
-- Run after phase_ar_public_reviews.sql and phase_as_hold_sources.sql.
-- Every PASS/FAIL row should say PASS. INFO rows are only for your information.
with
checks (position, check_name, result) as (
  select 1, 'Visitors can read the public review list',
    case when has_table_privilege('anon', 'public.reviews_public', 'select')
      then 'PASS' else 'FAIL' end
  union all
  select 2, 'Nobody can write through the public review list',
    case when not has_table_privilege('anon', 'public.reviews_public', 'insert, update, delete')
      and not has_table_privilege('authenticated', 'public.reviews_public', 'insert, update, delete')
      then 'PASS' else 'FAIL' end
  union all
  select 3, 'The public review list has only the five safe columns',
    case when (
      select string_agg(column_name, ', ' order by ordinal_position)
      from information_schema.columns
      where table_schema = 'public' and table_name = 'reviews_public'
    ) = 'provider_id, first_name, rating, comment, review_date'
      then 'PASS' else 'FAIL' end
  union all
  select 4, 'Visitors still cannot read the reviews table',
    case when not has_table_privilege('anon', 'public.reviews', 'select')
      then 'PASS' else 'FAIL' end
  union all
  select 5, 'The browser cannot read or write connection codes',
    case when not has_table_privilege('anon', 'public.booking_hold_sources', 'select, insert, update, delete')
      and not has_table_privilege('authenticated', 'public.booking_hold_sources', 'select, insert, update, delete')
      and (select relrowsecurity from pg_class where oid = 'public.booking_hold_sources'::regclass)
      then 'PASS' else 'FAIL' end
  union all
  select 6, 'The server can save and count connection codes',
    case when has_table_privilege('service_role', 'public.booking_hold_sources', 'select')
      and has_table_privilege('service_role', 'public.booking_hold_sources', 'insert')
      then 'PASS' else 'FAIL' end
  union all
  select 7, 'Reviews that are now public',
    'INFO: ' || (select count(*) from public.reviews_public)
  union all
  select 8, 'Public reviews without a completed and paid booking',
    'INFO: ' || (
      select count(*) from public.reviews r
      join public.pros p on p.id::text = r.provider_id::text and p.status = 'approved'
      where not exists (
        select 1 from public.bookings b
        where b.id = r.booking_id and b.status = 'completed' and b.payment_status = 'paid'
      )
    )
)
select check_name, result from checks order by position;
