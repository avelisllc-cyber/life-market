-- Rollback for phase_as_hold_sources.sql
-- The connection limit stops working; the limit per account stays. Bookings
-- keep working, because the server skips the limit when the table is missing.
-- This deletes the stored connection codes.

begin;

drop table if exists public.booking_hold_sources;

notify pgrst, 'reload schema';

commit;
