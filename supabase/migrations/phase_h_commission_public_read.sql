-- Apply after phase_g_commission_settings.sql.
-- Commission rates are shown publicly and read by checkout with the anon key.
-- Writes stay admin-only via "Admins manage commission settings".
drop policy if exists "Anyone can read commission settings"
  on public.admin_commission_settings;
create policy "Anyone can read commission settings"
  on public.admin_commission_settings for select to anon, authenticated
  using (true);

grant select on public.admin_commission_settings to anon;
