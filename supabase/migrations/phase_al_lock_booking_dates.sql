-- phase_al_lock_booking_dates.sql
-- 1) Booking dates and time slots can no longer be changed from the browser.
--    They decide when a job may be completed and what a cancellation refunds.
--    A Pro may still pick the customer's first or second choice while
--    accepting a 'pending' request.
-- 2) Lets the server list the Pro's share of a late cancellation fee in
--    provider_payouts.
--
-- Run after phase_ai_lock_permissions.sql. No table data is changed or deleted.
-- Rollback: supabase/rollback/phase_al_rollback.sql

begin;

set local search_path = public, pg_temp;

do $$
begin
  if to_regclass('security_backup.restore_steps') is null then
    raise exception 'Run phase_ai_lock_permissions.sql first.';
  end if;
end
$$;

-- Save the current function (only on the first run).
insert into security_backup.restore_steps (phase, statement)
select 'phase_al', pg_get_functiondef('public.limit_browser_booking_updates()'::regprocedure)
where not exists (select 1 from security_backup.restore_steps where phase = 'phase_al');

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
      'cslb_notice_acknowledged'
    ];
  end if;

  if old.status = 'pending' and exists (
    select 1 from public.pros
    where pros.id::text = old.provider_id::text and pros.user_id::text = auth.uid()::text
  ) then
    -- Only a date and time the customer asked for.
    if (new.accepted_date::text is not distinct from old.preferred_date::text
          and new.accepted_time_slot is not distinct from old.preferred_time_slot)
      or (new.accepted_date::text is not distinct from old.alternate_date::text
          and new.accepted_time_slot is not distinct from old.alternate_time_slot) then
      editable := editable || array['accepted_date', 'accepted_time_slot'];
    end if;
    -- The assigned Pro may accept a paid request. No other status change.
    if new.status = 'confirmed'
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

do $$
begin
  if not has_table_privilege('service_role', 'public.provider_payouts', 'insert') then
    grant insert on public.provider_payouts to service_role;
    insert into security_backup.restore_steps (phase, statement)
    values ('phase_al', 'revoke insert on public.provider_payouts from service_role');
  end if;
end
$$;

commit;
