-- Read only: this file changes no data. Run after phase_an.
-- It looks at real bookings as their customer and as their Pro would, then
-- lists one row per check. PASS is good. SKIP means there is no booking to try.
do $$
declare
  unpaid record;
  paid record;
  seen bigint;
  blocked boolean;
  results jsonb := '[]'::jsonb;
begin
  -- An unpaid and a paid booking whose Pro is a different, non-admin account.
  select b.id, b.customer_id, p.user_id as pro_user into unpaid
  from public.bookings b
  join public.pros p on p.id::text = b.provider_id::text
  join public.profiles pr on pr.id::text = p.user_id::text and pr.role <> 'admin'
  join auth.users u on u.id::text = p.user_id::text
    -- Also skip an address the admin rule still names (before phase_ao).
    and position('''' || lower(u.email) || '''' in
      lower(pg_get_functiondef('public.is_life_market_admin()'::regprocedure))) = 0
  where (b.status = 'pending_payment' or b.payment_status = 'pending')
    and b.customer_id is not null and b.customer_id::text <> p.user_id::text
  order by b.created_at desc limit 1;

  select b.id, b.customer_id, p.user_id as pro_user into paid
  from public.bookings b
  join public.pros p on p.id::text = b.provider_id::text
  join public.profiles pr on pr.id::text = p.user_id::text and pr.role <> 'admin'
  join auth.users u on u.id::text = p.user_id::text
    -- Also skip an address the admin rule still names (before phase_ao).
    and position('''' || lower(u.email) || '''' in
      lower(pg_get_functiondef('public.is_life_market_admin()'::regprocedure))) = 0
  where b.status <> 'pending_payment' and b.payment_status <> 'pending'
    and b.customer_id is not null and b.customer_id::text <> p.user_id::text
  order by b.created_at desc limit 1;

  if unpaid.id is null then
    results := results || jsonb_build_object('check', 'Unpaid bookings', 'result', 'SKIP: none with a separate Pro');
  else
    perform set_config('request.jwt.claim.sub', unpaid.customer_id::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', unpaid.customer_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into seen from public.bookings where id = unpaid.id;
    results := results || jsonb_build_object('check', 'Customer sees their own unpaid booking',
      'result', case when seen = 1 then 'PASS' else 'FAIL' end);
    select count(*) into seen from public.my_booking_contacts() where booking_id = unpaid.id;
    results := results || jsonb_build_object('check', 'Customer gets their own email for it',
      'result', case when seen = 1 then 'PASS' else 'FAIL' end);
    reset role;

    perform set_config('request.jwt.claim.sub', unpaid.pro_user::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', unpaid.pro_user, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into seen from public.bookings where id = unpaid.id;
    results := results || jsonb_build_object('check', 'Pro cannot see an unpaid booking',
      'result', case when seen = 0 then 'PASS' else 'FAIL' end);
    select count(*) into seen from public.my_booking_contacts() where booking_id = unpaid.id;
    results := results || jsonb_build_object('check', 'Pro gets no contact details from the function',
      'result', case when seen = 0 then 'PASS' else 'FAIL' end);
    reset role;
  end if;

  if paid.id is null then
    results := results || jsonb_build_object('check', 'Paid bookings', 'result', 'SKIP: none with a separate Pro');
  else
    perform set_config('request.jwt.claim.sub', paid.pro_user::text, true);
    perform set_config('request.jwt.claims',
      json_build_object('sub', paid.pro_user, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into seen from public.bookings where id = paid.id;
    results := results || jsonb_build_object('check', 'Pro still sees a paid booking',
      'result', case when seen = 1 then 'PASS' else 'FAIL' end);
    blocked := false;
    begin
      perform customer_email from public.bookings where id = paid.id;
    exception when insufficient_privilege then
      blocked := true;
    end;
    results := results || jsonb_build_object('check', 'Pro cannot read the customer email',
      'result', case when blocked then 'PASS' else 'FAIL' end);
    reset role;
  end if;

  perform set_config('life_market.check_results', results::text, false);
end
$$;

select row ->> 'check' as check_name, row ->> 'result' as result
from jsonb_array_elements(current_setting('life_market.check_results')::jsonb) as row;
