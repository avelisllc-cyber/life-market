-- Apply after phase_m_admin_controls.sql.
alter table public.platform_settings
  add column if not exists founding_pro_promotion_enabled boolean not null default true;
