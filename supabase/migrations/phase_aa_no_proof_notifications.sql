-- phase_aa_no_proof_notifications.sql
-- HARD STOP: Before/After proof uploads must persist silently. No notification
-- may be created for proof uploads (client, RPC, trigger, or DB insert).
--
-- 1) Delete any existing proof-related notifications (by type/title/body/metadata).
-- 2) Install a BEFORE INSERT OR UPDATE trigger that aborts proof notifications.

delete from public.notifications
where
  lower(coalesce(type, '')) ~ 'proof'
  or lower(coalesce(title, '')) ~ '(before[ /]*after[ /]*proof|proof uploaded|service proof)'
  or lower(coalesce(body, '')) ~ '(before[ /]*after[ /]*proof|service proof)'
  or coalesce(metadata::text, '') ~ '(before[ /]*after[ /]*proof|service proof)';

create or replace function public.block_proof_notifications()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Allow read-marker updates (only read_at changes) on non-proof rows.
  if tg_op = 'UPDATE' then
    if (to_jsonb(new) - 'read_at') = (to_jsonb(old) - 'read_at') then
      return new;
    end if;
  end if;
  if
    lower(coalesce(new.type, '')) ~ 'proof'
    or lower(coalesce(new.title, '')) ~ '(before[ /]*after[ /]*proof|proof uploaded|service proof)'
    or lower(coalesce(new.body, '')) ~ '(before[ /]*after[ /]*proof|service proof)'
    or coalesce(new.metadata::text, '') ~ '(before[ /]*after[ /]*proof|service proof)'
  then
    raise exception 'proof notifications are disabled (Before/After proof uploads are silent)'
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists block_proof_notifications on public.notifications;
create trigger block_proof_notifications
  before insert or update on public.notifications
  for each row
  execute function public.block_proof_notifications();

revoke insert, update, delete on public.notifications from anon;