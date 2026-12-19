-- Apply after phase_g_commission_settings.sql.
-- Server checkout and the public rates endpoint need only read access.
grant select on public.admin_commission_settings to service_role;
