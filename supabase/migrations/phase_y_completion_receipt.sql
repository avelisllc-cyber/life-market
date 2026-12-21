-- Apply after phase_x_background_check_verification.sql.
-- Adds mutual job-completion timestamps and payment-receipt email sent marker.
begin;

alter table public.bookings
  add column if not exists pro_completed_at timestamptz,
  add column if not exists customer_completed_at timestamptz,
  add column if not exists payment_receipt_sent_at timestamptz;

create index if not exists index_bookings_completion on public.bookings(pro_completed_at, customer_completed_at);

comment on column public.bookings.pro_completed_at is 'Timestamp when the Pro confirmed job completion.';
comment on column public.bookings.customer_completed_at is 'Timestamp when the customer confirmed job completion.';
comment on column public.bookings.payment_receipt_sent_at is 'Timestamp when the post-payment confirmation email was last sent (idempotency guard).';

-- Ensure completion timestamps can only move forward / be set by the booking party.
drop trigger if exists protect_booking_completion on public.bookings;
create or replace function public.protect_booking_completion()
returns trigger
language plpgsql
as $$
begin
  -- Admins may set any completion field.
  if public.is_life_market_admin() then
    return new;
  end if;

  declare
    is_pro boolean := exists (
      select 1 from public.pros
      where pros.id::text = new.provider_id::text
        and pros.user_id::text = auth.uid()::text
    );
    is_customer boolean := new.customer_id::text = auth.uid()::text;
  begin
    if not (is_pro or is_customer) then
      new.pro_completed_at := old.pro_completed_at;
      new.customer_completed_at := old.customer_completed_at;
      new.payment_receipt_sent_at := old.payment_receipt_sent_at;
      return new;
    end if;

    -- Pro may only set their own completion timestamp.
    if is_pro and not is_customer then
      if new.customer_completed_at is distinct from old.customer_completed_at then
        new.customer_completed_at := old.customer_completed_at;
      end if;
      if new.payment_receipt_sent_at is distinct from old.payment_receipt_sent_at then
        new.payment_receipt_sent_at := old.payment_receipt_sent_at;
      end if;
    end if;

    -- Customer may only set their own completion timestamp.
    if is_customer and not is_pro then
      if new.pro_completed_at is distinct from old.pro_completed_at then
        new.pro_completed_at := old.pro_completed_at;
      end if;
      if new.payment_receipt_sent_at is distinct from old.payment_receipt_sent_at then
        new.payment_receipt_sent_at := old.payment_receipt_sent_at;
      end if;
    end if;

    -- Completion timestamps cannot move backward.
    if new.pro_completed_at is not null and old.pro_completed_at is not null
       and new.pro_completed_at < old.pro_completed_at then
      new.pro_completed_at := old.pro_completed_at;
    end if;
    if new.customer_completed_at is not null and old.customer_completed_at is not null
       and new.customer_completed_at < old.customer_completed_at then
      new.customer_completed_at := old.customer_completed_at;
    end if;
    if new.payment_receipt_sent_at is not null and old.payment_receipt_sent_at is not null
       and new.payment_receipt_sent_at < old.payment_receipt_sent_at then
      new.payment_receipt_sent_at := old.payment_receipt_sent_at;
    end if;

    return new;
  end;
end;
$$;

create trigger protect_booking_completion
  before update on public.bookings
  for each row execute function public.protect_booking_completion();

commit;

