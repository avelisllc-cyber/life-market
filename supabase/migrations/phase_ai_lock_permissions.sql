-- phase_ai_lock_permissions.sql
-- Step 2 of 2. Locks down database permissions (REVIEW.md items 2, 3, 5, 6, 7, 8).
--
-- Run AFTER phase_ah_public_pros_view.sql AND after the updated code is running.
-- The old code reads public.pros directly and would show an empty marketplace.
--
-- Before changing anything, this file saves the current policies, grants, view
-- and trigger definitions in security_backup.restore_steps. The rollback file
-- restores exactly that saved state. Everything runs in one transaction: if any
-- statement fails, nothing changes.
--
-- No table data is changed or deleted.
-- Rollback: supabase/rollback/phase_ai_rollback.sql

begin;

set local search_path = public, pg_temp;

do $$
begin
  if to_regclass('public.pros_public') is null then
    raise exception 'Run phase_ah_public_pros_view.sql first.';
  end if;
end
$$;

-- ---------------------------------------------------------------------------
-- 0) Save the current state (only on the first run)
-- ---------------------------------------------------------------------------
create schema if not exists security_backup;
revoke all on schema security_backup from public, anon, authenticated;

create table if not exists security_backup.restore_steps (
  id bigint generated always as identity primary key,
  phase text not null,
  statement text not null,
  saved_at timestamptz not null default now()
);
alter table security_backup.restore_steps enable row level security;
revoke all on security_backup.restore_steps from public, anon, authenticated;

do $$
declare
  guarded_functions constant text[] := array[
    'mark_provider_payout_settled',
    'backfill_booking_completion_ledger',
    'backfill_completion_ledger',
    'auto_complete_pending_confirmations',
    'sync_booking_payout_state',
    'has_open_dispute',
    'provider_payout_ready'
  ];
  fn record;
  rel record;
begin
  if exists (select 1 from security_backup.restore_steps where phase = 'phase_ai') then
    return;
  end if;

  -- Policies. For messages and storage only the removed policies are saved.
  insert into security_backup.restore_steps (phase, statement)
  select 'phase_ai', format(
    'create policy %I on %I.%I as %s for %s to %s%s%s',
    p.policyname, p.schemaname, p.tablename, p.permissive, p.cmd,
    (select string_agg(quote_ident(r), ', ') from unnest(p.roles) as r),
    coalesce(' using (' || p.qual || ')', ''),
    coalesce(' with check (' || p.with_check || ')', '')
  )
  from pg_policies p
  where (p.schemaname = 'public'
      and (p.tablename in ('pros', 'bookings', 'leads')
        or (p.tablename = 'messages' and p.policyname like 'Anon demo%')))
    or (p.schemaname = 'storage' and p.tablename = 'objects'
      and p.policyname = 'lead_photos_public_read');

  -- Table and column grants.
  for rel in
    select c.oid, c.relname
    from pg_class c
    where c.relnamespace = 'public'::regnamespace
      and c.relname in ('bookings', 'provider_payouts', 'leads_public')
  loop
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_ai', format(
      'revoke all on public.%I from public, anon, authenticated', rel.relname));

    insert into security_backup.restore_steps (phase, statement)
    select 'phase_ai', format(
      'grant %s on public.%I to %s', a.privilege_type, rel.relname,
      case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end)
    from pg_class c
    cross join lateral aclexplode(c.relacl) as a
    left join pg_roles r on r.oid = a.grantee
    where c.oid = rel.oid
      and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'));

    insert into security_backup.restore_steps (phase, statement)
    select 'phase_ai', format(
      'grant %s (%I) on public.%I to %s', a.privilege_type, att.attname, rel.relname,
      case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end)
    from pg_attribute att
    cross join lateral aclexplode(att.attacl) as a
    left join pg_roles r on r.oid = a.grantee
    where att.attrelid = rel.oid and att.attnum > 0 and not att.attisdropped
      and (a.grantee = 0 or r.rolname in ('anon', 'authenticated'));
  end loop;

  -- Function execute rights.
  for fn in
    select p.oid, p.proname, p.proacl, p.proowner,
           pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname = any (guarded_functions)
  loop
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_ai', format(
      'revoke all on function public.%I(%s) from public, anon, authenticated, service_role',
      fn.proname, fn.args));

    insert into security_backup.restore_steps (phase, statement)
    select 'phase_ai', format(
      'grant execute on function public.%I(%s) to %s', fn.proname, fn.args,
      case when a.grantee = 0 then 'public' else quote_ident(r.rolname) end)
    from aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) as a
    left join pg_roles r on r.oid = a.grantee
    where a.grantee = 0 or r.rolname in ('anon', 'authenticated', 'service_role');
  end loop;

  -- Payout ledger trigger.
  insert into security_backup.restore_steps (phase, statement)
  select 'phase_ai', s.statement
  from pg_trigger t
  cross join lateral (values
    (1, 'drop trigger if exists trg_finalize_booking_completion on public.bookings'),
    (2, pg_get_triggerdef(t.oid))
  ) as s(position, statement)
  where t.tgrelid = 'public.bookings'::regclass
    and t.tgname = 'trg_finalize_booking_completion'
  order by s.position;

  -- Public leads view.
  if to_regclass('public.leads_public') is not null then
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_ai', 'create or replace view public.leads_public as '
      || pg_get_viewdef('public.leads_public'::regclass));
  end if;

  -- Marker so that a rollback is possible even if nothing above matched.
  insert into security_backup.restore_steps (phase, statement)
  values ('phase_ai', 'select 1');
end
$$;

-- ---------------------------------------------------------------------------
-- 1) Pros: private rows, no self-approval (items 2 and 7)
-- ---------------------------------------------------------------------------
alter table public.pros enable row level security;

do $$
declare
  policy_row record;
begin
  for policy_row in
    select tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('pros', 'bookings')
  loop
    execute format('drop policy %I on public.%I', policy_row.policyname, policy_row.tablename);
  end loop;
end
$$;

-- anon keeps its table grant but has no policy, so it sees no rows. Removing
-- the grant would break other policies that look up public.pros.
create policy "Pros and admins read pro rows"
  on public.pros for select to authenticated
  using (user_id::text = auth.uid()::text or public.is_life_market_admin());

create policy "Pros submit their own pending profile"
  on public.pros for insert to authenticated
  with check (user_id::text = auth.uid()::text and status = 'pending');

create policy "Pros resubmit their own unapproved profile"
  on public.pros for update to authenticated
  using (user_id::text = auth.uid()::text and status in ('pending', 'info_requested', 'rejected'))
  with check (user_id::text = auth.uid()::text and status = 'pending');

create policy "Admins manage pro profiles"
  on public.pros for all to authenticated
  using (public.is_life_market_admin())
  with check (public.is_life_market_admin());

-- For signed-in users who are not admins, trust columns are decided here and not
-- by the browser. The server (service_role) and database functions pass through.
create or replace function public.limit_browser_pro_writes()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  editable text[] := array[
    'full_name', 'business_name', 'category', 'zip_codes', 'service_scope',
    'hourly_rate', 'base_price', 'bio', 'custom_addons', 'portfolio',
    'verification_photo_path', 'verification_photo_front_path',
    'verification_photo_back_path', 'verification_selfie_path',
    'verification_vehicle_tool_path', 'identity_document_type',
    'identity_document_front_path', 'identity_document_back_path',
    'identity_selfie_path', 'identity_consent_at', 'legal_accepted_at',
    'legal_version', 'cslb_license_number', 'background_check_committed',
    'updated_at'
  ];
  license_changed boolean;
begin
  if current_user not in ('anon', 'authenticated') or public.is_life_market_admin() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    -- Keys for columns that do not exist are ignored.
    new := jsonb_populate_record(new, jsonb_build_object(
      'status', 'pending',
      'rating', 5,
      'review_count', 0,
      'completed_jobs', 0,
      'cancelled_jobs', 0,
      'badge_baseline_completed_jobs', 0,
      'badge_baseline_cancelled_jobs', 0,
      'badge_baseline_review_count', 0,
      'badge_baseline_rating', 5,
      'badge_tier', 'none',
      'trust_score', 0,
      'loyalty_tier', 'Bronze',
      'cslb_verified', false,
      'insurance_verified', false,
      'avatar_url', null,
      'stripe_account_id', null,
      'charges_enabled', false,
      'payouts_enabled', false,
      'details_submitted', false,
      'connect_status', 'not_connected',
      'onboarding_complete_at', null,
      'is_founding_pro', false,
      'founding_pro_approved_at', null,
      'founding_pro_promo_ends_at', null,
      'rejection_reason', null
    ));
    return new;
  end if;

  -- The only status a Pro may choose is "send back for review".
  if new.status = 'pending' then
    editable := editable || 'status'::text;
  end if;
  license_changed := new.cslb_license_number is distinct from old.cslb_license_number;

  new := jsonb_populate_record(new, (
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
    from jsonb_each(to_jsonb(old))
    where key <> all (editable)
  ));
  if license_changed then
    new.cslb_verified := false;
  end if;
  return new;
end;
$$;

revoke all on function public.limit_browser_pro_writes() from public, anon, authenticated;

-- "aaa_" makes this run before the other BEFORE triggers.
drop trigger if exists aaa_limit_browser_pro_writes on public.pros;
create trigger aaa_limit_browser_pro_writes
  before insert or update on public.pros
  for each row execute function public.limit_browser_pro_writes();

-- ---------------------------------------------------------------------------
-- 2) Bookings: created by the server only, completion locked (item 3)
-- ---------------------------------------------------------------------------
alter table public.bookings enable row level security;
revoke insert, delete, truncate on public.bookings from public, anon, authenticated;

create policy "Booking participants and admins read bookings"
  on public.bookings for select to authenticated
  using (
    customer_id::text = auth.uid()::text
    or exists (
      select 1 from public.pros
      where pros.id::text = bookings.provider_id::text and pros.user_id::text = auth.uid()::text
    )
    or public.is_life_market_admin()
  );

create policy "Booking participants and admins update bookings"
  on public.bookings for update to authenticated
  using (
    customer_id::text = auth.uid()::text
    or exists (
      select 1 from public.pros
      where pros.id::text = bookings.provider_id::text and pros.user_id::text = auth.uid()::text
    )
    or public.is_life_market_admin()
  )
  with check (
    customer_id::text = auth.uid()::text
    or exists (
      select 1 from public.pros
      where pros.id::text = bookings.provider_id::text and pros.user_id::text = auth.uid()::text
    )
    or public.is_life_market_admin()
  );

-- Allow-list for browser updates. Every column that is not listed silently keeps
-- its old value, including status, completion times, price and payment fields.
create or replace function public.limit_browser_booking_updates()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  editable text[] := array['checklist_state', 'updated_at'];
begin
  if current_user not in ('anon', 'authenticated') or public.is_life_market_admin() then
    return new;
  end if;

  if old.customer_id::text = auth.uid()::text then
    editable := editable || array[
      'customer_name', 'customer_email', 'customer_address', 'customer_city',
      'customer_zip', 'saved_address_id', 'customer_rating', 'customer_review',
      'service_date', 'preferred_date', 'preferred_time_slot', 'alternate_date',
      'alternate_time_slot', 'cslb_notice_acknowledged'
    ];
  end if;

  if exists (
    select 1 from public.pros
    where pros.id::text = old.provider_id::text and pros.user_id::text = auth.uid()::text
  ) then
    editable := editable || array['accepted_date', 'accepted_time_slot'];
    -- The assigned Pro may accept a paid request. No other status change.
    if old.status = 'pending' and new.status = 'confirmed'
      and old.payment_status in ('paid', 'captured', 'authorization_held', 'test_completed') then
      editable := editable || 'status'::text;
    end if;
  end if;

  new := jsonb_populate_record(new, (
    select coalesce(jsonb_object_agg(key, value), '{}'::jsonb)
    from jsonb_each(to_jsonb(old))
    where key <> all (editable)
  ));
  return new;
end;
$$;

revoke all on function public.limit_browser_booking_updates() from public, anon, authenticated;

drop trigger if exists aaa_limit_browser_booking_updates on public.bookings;
create trigger aaa_limit_browser_booking_updates
  before update on public.bookings
  for each row execute function public.limit_browser_booking_updates();

-- Other triggers recompute payout_status on browser updates; undo that last.
create or replace function public.keep_booking_payout_status()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user in ('anon', 'authenticated') and not public.is_life_market_admin() then
    new := jsonb_populate_record(new,
      jsonb_build_object('payout_status', to_jsonb(old) -> 'payout_status'));
  end if;
  return new;
end;
$$;

revoke all on function public.keep_booking_payout_status() from public, anon, authenticated;

drop trigger if exists zzz_keep_booking_payout_status on public.bookings;
create trigger zzz_keep_booking_payout_status
  before update on public.bookings
  for each row execute function public.keep_booking_payout_status();

-- ---------------------------------------------------------------------------
-- 3) Payouts: server only (items 3 and 5)
-- ---------------------------------------------------------------------------
revoke insert, update, delete, truncate on public.provider_payouts from public, anon, authenticated;

-- Create the ledger row only when a booking BECOMES completed. Before this,
-- any later update of a completed booking reset a paid payout to
-- 'pending_clearance'.
do $$
begin
  if exists (
    select 1 from pg_trigger
    where tgrelid = 'public.bookings'::regclass and tgname = 'trg_finalize_booking_completion'
  ) then
    drop trigger trg_finalize_booking_completion on public.bookings;
    create trigger trg_finalize_booking_completion
      before update of status, pro_completed_at, customer_completed_at, completed_at on public.bookings
      for each row
      when (
        old.status is distinct from 'completed'
        and (
          new.status = 'completed'
          or (new.pro_completed_at is not null and new.customer_completed_at is not null)
        )
      )
      execute function public.finalize_booking_completion();
  end if;
end
$$;

-- Functions that run with owner rights may only be called by the server.
do $$
declare
  fn record;
begin
  for fn in
    select p.proname, pg_get_function_identity_arguments(p.oid) as args
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'mark_provider_payout_settled', 'backfill_booking_completion_ledger',
        'backfill_completion_ledger',
        'auto_complete_pending_confirmations', 'sync_booking_payout_state',
        'has_open_dispute', 'provider_payout_ready'
      )
  loop
    execute format('revoke all on function public.%I(%s) from public, anon, authenticated',
      fn.proname, fn.args);
    execute format('grant execute on function public.%I(%s) to service_role', fn.proname, fn.args);
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- 4) Demo policies from the removed supabase/schema.sql (item 6)
-- ---------------------------------------------------------------------------
drop policy if exists "Anon demo read messages" on public.messages;
drop policy if exists "Anon demo manage messages" on public.messages;

-- ---------------------------------------------------------------------------
-- 5) Leads: owner and approved Pros only (item 8)
-- ---------------------------------------------------------------------------
do $$
declare
  definition text;
begin
  if to_regclass('public.leads') is not null then
    drop policy if exists "Providers can view open leads" on public.leads;
  end if;

  -- The bucket is private and the app hands out signed links from the server.
  -- This policy let anyone list and download every lead photo.
  drop policy if exists "lead_photos_public_read" on storage.objects;

  if to_regclass('public.leads_public') is not null then
    definition := rtrim(pg_get_viewdef('public.leads_public'::regclass), E'; \n');
    -- Add the reader check once; column names and types stay the same.
    if position('is_life_market_admin' in definition) = 0 then
      execute 'create or replace view public.leads_public as select * from ('
        || definition
        || ') as open_leads where public.is_life_market_admin() or exists ('
        || 'select 1 from public.pros p where p.user_id::text = auth.uid()::text and p.status = ''approved'')';
    end if;
    revoke all on public.leads_public from public, anon, authenticated;
    grant select on public.leads_public to authenticated;
  end if;
end
$$;

notify pgrst, 'reload schema';

commit;
