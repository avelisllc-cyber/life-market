-- Puts the photos as text back, from the copy made by photo_text_backup.sql.
-- Only needed if moved photos do not show. Files in storage are kept.
-- Run phase_aq_rollback.sql first if phase_aq was run.

begin;

update public.messages m
set attachments = b.value
from security_backup.photo_text_backup b
where b.source = 'messages.attachments' and b.row_id = m.id::text;

update public.pros p
set portfolio = b.value
from security_backup.photo_text_backup b
where b.source = 'pros.portfolio' and b.row_id = p.id::text;

-- Only the proof part, so ticks made since then are kept.
update public.bookings k
set checklist_state = jsonb_set(k.checklist_state, '{serviceProof}', b.value -> 'serviceProof')
from security_backup.photo_text_backup b
where b.source = 'bookings.checklist_state' and b.row_id = k.id::text
  and b.value ? 'serviceProof';

commit;
