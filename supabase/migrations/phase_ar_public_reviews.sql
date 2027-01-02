-- phase_ar_public_reviews.sql
-- Adds public.reviews_public, the only list of reviews that visitors and other
-- customers may read: the Pro, the reviewer's first name, rating, text and date.
-- No account ids, last names, emails, booking ids or booking codes (the review
-- id contains the booking code, so it is not listed either).
-- Email addresses and phone numbers typed into a review are hidden.
--
-- This file only adds an object, so the current site keeps working.
-- Run it after phase_am_server_only_reviews.sql and BEFORE deploying the code
-- that reads reviews_public. No table data is changed or deleted.
-- Rollback: supabase/rollback/phase_ar_rollback.sql

begin;

set local search_path = public, pg_temp;

do $$
begin
  -- Without phase_am the browser can still write reviews under any name.
  if has_table_privilege('authenticated', 'public.reviews', 'insert') then
    raise exception 'Run phase_am_server_only_reviews.sql first.';
  end if;
end
$$;

-- The view is intentionally not "security_invoker": it runs with the owner's
-- rights and its own columns and WHERE clause decide what is public.
create or replace view public.reviews_public
with (security_barrier = true) as
select
  r.provider_id::text as provider_id,
  -- The first word of the name. "Customer" when that word could be something
  -- else: "Last, First", an email address, or a number.
  case
    when name.first_word = '' or position(',' in r.reviewer_name) > 0
      or r.reviewer_name ~ '@' or name.first_word ~ '[0-9/:]'
      or length(name.first_word) > 30
    then 'Customer'
    else name.first_word
  end as first_name,
  r.rating,
  regexp_replace(
    regexp_replace(
      r.comment,
      '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
      '[hidden]',
      'g'
    ),
    '([+]?[[:space:].-]*1[[:space:].-]*)?(\(?[0-9]{3}\)?[[:space:].-]*)[0-9]{3}[[:space:].-]*[0-9]{4}',
    '[hidden]',
    'g'
  ) as comment,
  (r.created_at at time zone 'America/Los_Angeles')::date as review_date
from public.reviews r
cross join lateral (
  select coalesce(
    (regexp_split_to_array(
      regexp_replace(coalesce(r.reviewer_name, ''), '^[[:space:]]+', ''),
      '[[:space:]._+]+'
    ))[1],
    ''
  ) as first_word
) as name
where exists (
  select 1 from public.pros p
  where p.id::text = r.provider_id::text and p.status = 'approved'
);

-- Supabase grants every privilege on new objects by default, and this view
-- bypasses row level security, so remove everything first.
revoke all on public.reviews_public from public, anon, authenticated, service_role;
grant select on public.reviews_public to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
