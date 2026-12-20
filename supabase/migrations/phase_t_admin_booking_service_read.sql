-- Apply after phase_s_paid_booking_holds.sql.
-- Service-role RLS bypass does not grant table-level privileges.
grant select on public.profiles, public.pros to service_role;
