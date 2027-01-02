-- Rollback for phase_aq_no_text_photos.sql

begin;

drop trigger if exists reject_text_photos on public.messages;
drop trigger if exists reject_text_photos on public.pros;
drop trigger if exists reject_text_photos on public.bookings;
drop function if exists public.reject_text_photos();

commit;
