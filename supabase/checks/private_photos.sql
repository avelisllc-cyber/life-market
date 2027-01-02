-- Read only: one SELECT. It changes no data and no settings.
-- Run after phase_ap_private_photos.sql. Every row should say PASS.

with
rules (name) as (
  select policyname from pg_policies where schemaname in ('public', 'storage')
),
checks (position, check_name, ok) as (
  select 1, 'Both new buckets are private with a 5 MB limit',
    (select count(*) from storage.buckets
      where id in ('booking-chat-photos', 'pro-portfolio-photos')
        and not public and file_size_limit = 5242880) = 2
  union all
  select 2, 'Chat photo rules are in place',
    (select count(*) from rules where name in (
      'Booking participants read chat photos', 'Booking participants upload chat photos')) = 2
  union all
  select 3, 'Portfolio photo rules are in place',
    (select count(*) from rules where name in (
      'Published portfolio photos are visible', 'Pros and admins read portfolio photos',
      'Pros upload portfolio photos', 'Pros delete unpublished portfolio photos')) = 4
  union all
  select 4, 'Only the uploader can change a proof, until it is locked',
    (select count(*) from pg_policies
      where permissive = 'RESTRICTIVE' and policyname in (
        'Proof caption only by uploader while open', 'Proof removal only by uploader while open',
        'Proof records only for own files', 'Proof files removed only by uploader while open',
        'Proof and chat files are never changed')) = 5
  union all
  select 5, 'Row level security is on for booking_proofs',
    (select relrowsecurity from pg_class where oid = 'public.booking_proofs'::regclass)
  union all
  select 6, 'The browser may change only the caption',
    has_column_privilege('authenticated', 'public.booking_proofs', 'caption', 'update')
      and not has_column_privilege('authenticated', 'public.booking_proofs', 'storage_path', 'update')
      and not has_column_privilege('authenticated', 'public.booking_proofs', 'uploaded_by', 'update')
  union all
  select 7, 'The server can move old photos',
    has_table_privilege('service_role', 'public.messages', 'update')
      and has_table_privilege('service_role', 'public.pros', 'update')
      and has_table_privilege('service_role', 'public.bookings', 'update')
)
select check_name, case when ok then 'PASS' else 'FAIL' end as result
from checks
order by position;
