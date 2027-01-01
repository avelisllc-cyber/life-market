-- 20261231000000_add_customer_platform_fee.sql
-- Persist the customer-side Platform Fee separately on bookings.
-- public.bookings.platform_fee continues to store the Pro commission and
-- public.bookings.protection_fee is unchanged. Existing rows default to 0.

alter table public.bookings
  add column if not exists customer_platform_fee numeric(10,2) not null default 0;
