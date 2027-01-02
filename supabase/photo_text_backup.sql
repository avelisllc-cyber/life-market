-- Copies every value that holds a photo as text into a closed backup table,
-- before scripts/move-photos-to-storage.mjs changes it. No original is changed.
-- Safe to run again: a saved copy is never overwritten.
-- Restore: supabase/rollback/photo_text_restore.sql

begin;

create schema if not exists security_backup;
revoke all on schema security_backup from public, anon, authenticated;

create table if not exists security_backup.photo_text_backup (
  source text not null,
  row_id text not null,
  value jsonb not null,
  saved_at timestamptz not null default now(),
  primary key (source, row_id)
);
revoke all on security_backup.photo_text_backup from public, anon, authenticated;

insert into security_backup.photo_text_backup (source, row_id, value)
select 'messages.attachments', id::text, attachments
from public.messages where attachments::text like '%"data:%'
union all
select 'pros.portfolio', id::text, portfolio
from public.pros where portfolio::text like '%"data:%'
union all
select 'bookings.checklist_state', id::text, checklist_state
from public.bookings where checklist_state::text like '%"data:%'
on conflict (source, row_id) do nothing;

commit;

-- The result shows what is saved now.
select source, count(*) as rows,
  round(sum(length(value::text)) / 1048576.0, 2) as approx_mb
from security_backup.photo_text_backup
group by source
order by source;
