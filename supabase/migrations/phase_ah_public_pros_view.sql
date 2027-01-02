-- phase_ah_public_pros_view.sql
-- Step 1 of 2. Adds public.pros_public, the only list of Pros that visitors and
-- customers may read. It contains no account ids, Stripe ids or identity
-- document paths.
--
-- This file only adds an object, so the current site keeps working.
-- Run it BEFORE deploying the code that reads pros_public.
-- Rollback: supabase/rollback/phase_ah_rollback.sql

begin;

-- The view is intentionally not "security_invoker": it runs with the owner's
-- rights and its own WHERE clause decides what is public.
create or replace view public.pros_public
with (security_barrier = true) as
select
  id,
  full_name,
  business_name,
  category,
  zip_codes,
  service_scope,
  hourly_rate,
  base_price,
  bio,
  avatar_url,
  custom_addons,
  portfolio,
  rating,
  review_count,
  cslb_license_number,
  cslb_verified,
  insurance_verified,
  background_check_status,
  background_check_checked_at,
  loyalty_tier,
  badge_tier,
  trust_score,
  completed_jobs,
  cancelled_jobs,
  status
from public.pros
where status = 'approved';

-- Supabase grants every privilege on new objects by default. A simple view is
-- writable and would bypass row level security, so remove everything first.
revoke all on public.pros_public from public, anon, authenticated, service_role;
grant select on public.pros_public to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
