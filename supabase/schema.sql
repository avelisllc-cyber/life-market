create extension if not exists pgcrypto;

create table if not public.pros (
  id text primary key,
  user_id uuid references auth.users(id),
  full_name text not null,
  business_name text not null,
  category text not null,
  zip_codes text[] not null default '{}',
  hourly_rate numeric(10,2) not null default 0,
  base_price numeric(10,2) not null default 0,
  custom_addons jsonb not null default '[]'::jsonb,
  portfolio jsonb not null default '[]'::jsonb,
  rating numeric(3,2) not null default 5,
  review_count integer not null default 0,
  cslb_license_number text,
  cslb_verified boolean not null default false,
  insurance_verified boolean not null default false,
  background_check_status text not null default 'pending',
  loyalty_tier text not null default 'Bronze'
    check (loyalty_tier in ('Bronze', 'Silver', 'Gold')),
  completed_jobs integer not null default 0,
  status text not null default 'approved'
    check (status in ('pending', 'approved', 'info_requested', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not public.bookings (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  customer_name text,
  customer_email text,
  customer_address text,
  customer_city text,
  customer_zip text,
  saved_address_id text,
  customer_rating integer check (customer_rating between 1 and 5),
  customer_review text,
  provider_id text references public.pros(id),
  provider_name text,
  category text,
  selected_package jsonb not null default '{}'::jsonb,
  add_ons jsonb not null default '[]'::jsonb,
  total_amount numeric(10,2) not null default 0,
  service_date date not null default current_date,
  preferred_date date,
  preferred_time_slot text,
  alternate_date date,
  alternate_time_slot text,
  accepted_date date,
  accepted_time_slot text,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'completed', 'cancelled')),
  cslb_notice_acknowledged boolean not null default false,
  checklist_state jsonb not null default '{}'::jsonb,
  stripe_payment_intent_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not public.messages (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  sender_role text not null check (sender_role in ('customer', 'pro')),
  content text not null,
  has_masked_contact boolean not null default false,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists index_bookings_provider_status on public.bookings(provider_id, status);
create index if not exists index_bookings_code on public.bookings(code);
create index if not exists index_messages_booking_created on public.messages(booking_id, created_at);
alter table public.messages
  add column if not exists attachments jsonb not null default '[]'::jsonb;
alter table public.pros
  add column if not exists portfolio jsonb not null default '[]'::jsonb;
alter table public.bookings
  add column if not exists customer_address text,
  add column if not exists customer_city text,
  add column if not exists saved_address_id text,
  add column if not exists customer_rating integer,
  add column if not exists customer_review text;
create index if not exists index_pros_zip_codes on public.pros using gin(zip_codes);
create index if not exists index_pros_category on public.pros(category);

alter table public.pros enable row level security;
alter table public.bookings enable row level security;
alter table public.messages enable row level security;

drop policy if exists "Public can read pros" on public.pros;
create policy "Public can read pros"
  on public.pros for select using (true);

drop policy if exists "Pros can manage own profile" on public.pros;
create policy "Pros can manage own profile"
  on public.pros for all
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "Anon demo read bookings" on public.bookings;
create policy "Anon demo read bookings"
  on public.bookings for select using (true);

drop policy if exists "Anon demo manage bookings" on public.bookings;
create policy "Anon demo manage bookings"
  on public.bookings for all
  using (true)
  with check (true);

drop policy if exists "Anon demo read messages" on public.messages;
create policy "Anon demo read messages"
  on public.messages for select using (true);

drop policy if exists "Anon demo manage messages" on public.messages;
create policy "Anon demo manage messages"
  on public.messages for all
  using (true)
  with check (true);
