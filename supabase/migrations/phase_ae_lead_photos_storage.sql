-- phase_ae_lead_photos_storage.sql
-- Lead photos in a private storage bucket, scoped to the lead owner's folder.
--
-- Object path format (set by app/api/leads/[id]/photos/route.ts):
--   {customer_uuid}/{lead_uuid}/{random_uuid}.{jpg|jpeg|png|gif|webp}
--
-- 1) Private storage bucket `lead-photos` (not public).
-- 2) Storage RLS on storage.objects:
--    - Lead owner (and admins) can read objects under their folders.
--    - Lead owner can upload/delete objects only for leads they own.
--    - Admins can manage all lead photo objects.
-- Uploads from the API route use the service role and bypass RLS; these
-- policies are defense-in-depth for direct client access.

-- Private bucket.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'lead-photos',
  'lead-photos',
  false,
  10485760,
  array['image/jpeg','image/png','image/gif','image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg','image/png','image/gif','image/webp'];

-- Storage object policies scoped to the lead owner's folder.
drop policy if exists "Lead owners read own lead photo objects" on storage.objects;
create policy "Lead owners read own lead photo objects"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'lead-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_life_market_admin()
    )
  );

drop policy if exists "Lead owners upload own lead photo objects" on storage.objects;
create policy "Lead owners upload own lead photo objects"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'lead-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.leads l
      where l.id::text = (storage.foldername(name))[2]
        and l.customer_id = auth.uid()
    )
  );

drop policy if exists "Lead owners delete own lead photo objects" on storage.objects;
create policy "Lead owners delete own lead photo objects"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'lead-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1 from public.leads l
      where l.id::text = (storage.foldername(name))[2]
        and l.customer_id = auth.uid()
    )
  );

drop policy if exists "Admins manage lead photo objects" on storage.objects;
create policy "Admins manage lead photo objects"
  on storage.objects for all to authenticated
  using (bucket_id = 'lead-photos' and public.is_life_market_admin())
  with check (bucket_id = 'lead-photos' and public.is_life_market_admin());
