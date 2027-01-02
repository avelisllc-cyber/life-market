-- Read-only. Run after phase_ai_lock_permissions.sql.
-- Every check should say PASS. Rows marked INFO or WARNING are for you to review.
with checks(check_name, ok) as (
  values
    ('Visitors can read pros_public',
      has_table_privilege('anon', 'public.pros_public', 'select')),
    ('Nobody can write through pros_public',
      not has_table_privilege('authenticated', 'public.pros_public', 'insert,update,delete')
      and not has_table_privilege('anon', 'public.pros_public', 'insert,update,delete')),
    ('Browser cannot create or delete bookings',
      not has_table_privilege('authenticated', 'public.bookings', 'insert,delete')
      and not has_table_privilege('anon', 'public.bookings', 'insert,delete')),
    ('Browser cannot write payouts',
      not has_table_privilege('authenticated', 'public.provider_payouts', 'insert,update,delete')),
    -- Every owner-rights function the browser may call must be listed here.
    ('No unexpected owner-rights function is callable from the browser',
      not exists (
        select 1 from pg_proc p
        where p.pronamespace = 'public'::regnamespace
          and p.prosecdef
          and p.prorettype not in ('trigger'::regtype, 'event_trigger'::regtype)
          and p.proname not in ('appeal_dispute', 'can_access_dispute_id',
            'dispute_opening_window_allows', 'dispute_participant_role',
            'get_pro_booked_slots', 'is_life_market_admin', 'my_booking_contacts', 'unlock_lead')
          and (has_function_privilege('anon', p.oid, 'execute')
            or has_function_privilege('authenticated', p.oid, 'execute')))),
    ('Lead photos are not public',
      not exists (select 1 from pg_policies where schemaname = 'storage'
        and policyname = 'lead_photos_public_read')),
    ('No demo policies remain',
      not exists (select 1 from pg_policies where policyname like 'Anon demo%')),
    ('Booking guard triggers exist',
      (select count(*) from pg_trigger where tgrelid = 'public.bookings'::regclass
        and tgname in ('aaa_limit_browser_booking_updates', 'zzz_keep_booking_payout_status')) = 2),
    ('Pro guard trigger exists',
      exists (select 1 from pg_trigger where tgrelid = 'public.pros'::regclass
        and tgname = 'aaa_limit_browser_pro_writes')),
    ('Row level security is on for pros, bookings and leads',
      not exists (select 1 from pg_class where relnamespace = 'public'::regnamespace
        and relname in ('pros', 'bookings', 'leads') and not relrowsecurity))
)
select check_name, case when ok then 'PASS' else 'FAIL' end as result from checks
union all
-- Any other SELECT policy on leads that is not limited to the owner or admins.
select 'Extra leads read policy: ' || policyname, 'FAIL'
from pg_policies
where schemaname = 'public' and tablename = 'leads' and cmd in ('SELECT', 'ALL')
  and coalesce(qual, '') not like '%auth.uid()%' and coalesce(qual, '') not like '%is_life_market_admin%'
union all
select 'Discovery form can insert leads (REVIEW note)',
  case when to_regclass('public.leads') is null then 'INFO: no leads table'
       when has_any_column_privilege('authenticated', to_regclass('public.leads'), 'insert')
         and has_any_column_privilege('authenticated', to_regclass('public.leads'), 'select') then 'INFO: yes'
       else 'INFO: no, the form cannot save' end
union all
select 'Confirmed or completed bookings that were never paid',
  'INFO: ' || count(*)::text from public.bookings
  where status in ('confirmed', 'completed') and payment_status in ('pending')
union all
select 'Approved Pros whose identity review is not approved',
  'INFO: ' || count(*)::text from public.pros
  where status = 'approved' and verification_status <> 'approved'
union all
-- Tables the browser can reach that have no row level security at all.
select 'Table open to the browser without row level security: ' || c.relname, 'WARNING'
from pg_class c
where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and not c.relrowsecurity
  and (has_table_privilege('anon', c.oid, 'select,insert,update,delete')
    or has_table_privilege('authenticated', c.oid, 'select,insert,update,delete'))
union all
-- Server rights that existing features need. phase_ai does not change these.
select 'Server can ' || item.label,
       'INFO: ' || case when has_table_privilege('service_role', item.table_name, item.privilege)
         then 'yes' else 'no' end
from (values
  ('save reviews', 'public.reviews', 'insert'),
  ('read payouts', 'public.provider_payouts', 'select'),
  ('update Pro Stripe accounts', 'public.pros', 'update')
) as item(label, table_name, privilege);
