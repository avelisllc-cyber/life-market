-- Read only: this file changes nothing.
-- Until this fix, approving a Pro marked their license as verified automatically,
-- and (before phase_ai) the Pro's own insurance checkbox counted as verified.
-- Check the proof for every Pro listed here. Untick what you cannot confirm on
-- the admin page.
select id, full_name, business_name, category, status,
       cslb_license_number, cslb_verified, insurance_verified, created_at
from public.pros
where cslb_verified or insurance_verified
order by status, full_name;
