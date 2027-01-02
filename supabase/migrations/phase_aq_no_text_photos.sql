-- phase_aq_no_text_photos.sql
-- Stops new photos from being saved as text. Run it LAST: after the new code is
-- live and the old photos are moved. Rows that still hold an old photo as text
-- can still be updated.
-- Rollback: supabase/rollback/phase_aq_rollback.sql

begin;

create or replace function public.reject_text_photos()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  column_name text := tg_argv[0];
  added text := to_jsonb(new) ->> column_name;
  existing text := case when tg_op = 'UPDATE' then to_jsonb(old) ->> column_name end;
begin
  if added like '%"data:image%' and coalesce(existing, '') not like '%"data:image%' then
    raise exception 'Photos must be uploaded to storage, not saved as text.' using errcode = '22023';
  end if;
  return new;
end;
$$;

revoke all on function public.reject_text_photos() from public, anon, authenticated;

drop trigger if exists reject_text_photos on public.messages;
create trigger reject_text_photos
  before insert or update on public.messages
  for each row execute function public.reject_text_photos('attachments');

drop trigger if exists reject_text_photos on public.pros;
create trigger reject_text_photos
  before insert or update on public.pros
  for each row execute function public.reject_text_photos('portfolio');

drop trigger if exists reject_text_photos on public.bookings;
create trigger reject_text_photos
  before insert or update on public.bookings
  for each row execute function public.reject_text_photos('checklist_state');

commit;
