-- Rollback for phase_ar_public_reviews.sql
-- Visitors and other customers stop seeing reviews. No review is deleted.

begin;

drop view if exists public.reviews_public;

notify pgrst, 'reload schema';

commit;
