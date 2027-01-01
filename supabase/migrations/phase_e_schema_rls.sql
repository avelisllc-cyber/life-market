create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text not null default '',
  default_zip text,
  phone text,
  avatar_url text,
  role text not null default 'customer'
    check (role in ('customer', 'pro', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.profiles
  add column if not exists id uuid,
  add column if not exists email text,
  add column if not exists full_name text,
  add column if not exists default_zip text,
  add column if not exists phone text,
  add column if not exists avatar_url text,
  add column if not exists role text,
  add column if not exists created_at timestamptz,
  add column if not exists updated_at timestamptz;

create table if not exists public.pros (
  id text primary key,
  user_id uuid references auth.users(id) on delete set null,
  full_name text not null,
  business_name text not null,
  category text not null,
  zip_codes text[] not null default '{}',
  service_scope text[] not null default '{}',
  hourly_rate numeric(10,2) not null default 0,
  base_price numeric(10,2) not null default 0,
  bio text,
  avatar_url text,
  verification_photo_path text,
  custom_addons jsonb not null default '[]'::jsonb,
  portfolio jsonb not null default '[]'::jsonb,
  rating numeric(3,2) not null default 5,
  review_count integer not null default 0,
  cslb_license_number text,
  cslb_verified boolean not null default false,
  insurance_verified boolean not null default false,
  background_check_committed boolean not null default false,
  background_check_status text not null default 'pending',
  loyalty_tier text not null default 'Bronze'
    check (loyalty_tier in ('Bronze', 'Silver', 'Gold')),
  completed_jobs integer not null default 0,
  cancelled_jobs integer not null default 0,
  badge_baseline_completed_jobs integer not null default 0,
  badge_baseline_cancelled_jobs integer not null default 0,
  badge_tier text not null default 'none'
    check (badge_tier in ('none', 'bronze', 'silver', 'gold')),
  trust_score integer not null default 0
    check (trust_score between 0 and 100),
  badge_baseline_review_count integer not null default 0,
  badge_baseline_rating numeric(3,2) not null default 5,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'info_requested', 'rejected')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

update public.pros
set loyalty_tier = 'Gold'
where loyalty_tier not in ('Bronze', 'Silver', 'Gold');

alter table public.pros
  drop constraint if exists pros_loyalty_tier_check;

alter table public.pros
  add constraint pros_loyalty_tier_check
  check (loyalty_tier in ('Bronze', 'Silver', 'Gold'));

alter table public.pros
  add column if not exists id text,
  add column if not exists user_id uuid,
  add column if not exists full_name text,
  add column if not exists business_name text,
  add column if not exists category text,
  add column if not exists zip_codes text[],
  add column if not exists service_scope text[],
  add column if not exists hourly_rate numeric(10,2),
  add column if not exists base_price numeric(10,2),
  add column if not exists bio text,
  add column if not exists avatar_url text,
  add column if not exists verification_photo_path text,
  add column if not exists custom_addons jsonb,
  add column if not exists portfolio jsonb,
  add column if not exists rating numeric(3,2),
  add column if not exists review_count integer,
  add column if not exists cslb_license_number text,
  add column if not exists cslb_verified boolean,
  add column if not exists insurance_verified boolean,
  add column if not exists background_check_committed boolean,
  add column if not exists background_check_status text,
  add column if not exists loyalty_tier text,
  add column if not exists completed_jobs integer,
  add column if not exists cancelled_jobs integer not null default 0,
  add column if not exists badge_baseline_completed_jobs integer,
  add column if not exists badge_baseline_cancelled_jobs integer,
  add column if not exists badge_tier text not null default 'none',
  add column if not exists trust_score integer not null default 0,
  add column if not exists badge_baseline_review_count integer,
  add column if not exists badge_baseline_rating numeric(3,2),
  add column if not exists status text,
  add column if not exists created_at timestamptz,
  add column if not exists updated_at timestamptz;

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  customer_id uuid references auth.users(id) on delete set null,
  customer_name text,
  customer_email text,
  customer_address text,
  customer_city text,
  customer_zip text,
  saved_address_id text,
  customer_rating integer check (customer_rating between 1 and 5),
  customer_review text,
  provider_id text references public.pros(id) on delete set null,
  pro_id text,
  provider_name text,
  category text,
  selected_package jsonb not null default '{}'::jsonb,
  add_ons jsonb not null default '[]'::jsonb,
  total_amount numeric(10,2) not null default 0,
  base_amount numeric(10,2) not null default 0,
  addons_amount numeric(10,2) not null default 0,
  platform_fee numeric(10,2) not null default 0,
  protection_fee numeric(10,2) not null default 0,
  pro_payout numeric(10,2) not null default 0,
  payment_status text not null default 'pending'
    check (payment_status in (
      'pending',
      'paid',
      'captured',
      'authorization_held',
      'pending_customer_sign_off',
      'released_to_pro',
      'refunded'
    )),
  cancelled_at timestamptz,
  cancelled_by uuid references auth.users(id) on delete set null,
  cancellation_fee numeric(10,2) not null default 0,
  refunded_at timestamptz,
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
  cslb_license_number text,
  requires_cslb boolean not null default false,
  checklist_state jsonb not null default '{}'::jsonb,
  stripe_payment_intent_id text,
  stripe_checkout_session_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.bookings
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists code text,
  add column if not exists customer_id uuid,
  add column if not exists customer_name text,
  add column if not exists customer_email text,
  add column if not exists customer_address text,
  add column if not exists customer_city text,
  add column if not exists customer_zip text,
  add column if not exists saved_address_id text,
  add column if not exists customer_rating integer,
  add column if not exists customer_review text,
  add column if not exists provider_id text,
  add column if not exists pro_id text,
  add column if not exists provider_name text,
  add column if not exists category text,
  add column if not exists selected_package jsonb,
  add column if not exists add_ons jsonb,
  add column if not exists total_amount numeric(10,2),
  add column if not exists base_amount numeric(10,2),
  add column if not exists addons_amount numeric(10,2),
  add column if not exists platform_fee numeric(10,2),
  add column if not exists protection_fee numeric(10,2),
  add column if not exists pro_payout numeric(10,2),
  add column if not exists payment_status text,
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancelled_by uuid,
  add column if not exists cancellation_fee numeric(10,2),
  add column if not exists refunded_at timestamptz,
  add column if not exists service_date date,
  add column if not exists preferred_date date,
  add column if not exists preferred_time_slot text,
  add column if not exists alternate_date date,
  add column if not exists alternate_time_slot text,
  add column if not exists accepted_date date,
  add column if not exists accepted_time_slot text,
  add column if not exists status text,
  add column if not exists cslb_notice_acknowledged boolean,
  add column if not exists cslb_license_number text,
  add column if not exists requires_cslb boolean,
  add column if not exists checklist_state jsonb,
  add column if not exists stripe_payment_intent_id text,
  add column if not exists stripe_checkout_session_id text,
  add column if not exists created_at timestamptz,
  add column if not exists updated_at timestamptz;

alter table public.bookings
  drop constraint if exists bookings_payment_status_check;
alter table public.bookings
  alter column payment_status set default 'pending',
  add constraint bookings_payment_status_check
    check (payment_status in (
      'pending',
      'paid',
      'captured',
      'authorization_held',
      'pending_customer_sign_off',
      'released_to_pro',
      'refunded'
    ));

-- Existing databases may store these columns as text; blank or invalid values become null.
create or replace function pg_temp.safe_to_date(value text)
returns date
language plpgsql
as $$
begin
  if btrim(value) ~ '^\d{4}-\d{2}-\d{2}($|[ T])' then
    return left(btrim(value), 10)::date;
  end if;
  return null;
exception
  when datetime_field_overflow or invalid_datetime_format then
    return null;
end;
$$;

update public.bookings
set service_date = coalesce(
  pg_temp.safe_to_date(preferred_date::text),
  created_at::date,
  current_date
)
where nullif(btrim(service_date::text), '') is null;
alter table public.bookings
  alter column service_date set default current_date,
  alter column service_date set not null;

create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  sender_id uuid references auth.users(id) on delete set null,
  sender_role text not null check (sender_role in ('customer', 'pro')),
  body text,
  content text not null,
  has_masked_contact boolean not null default false,
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.messages
  add column if not exists id uuid default gen_random_uuid(),
  add column if not exists booking_id uuid,
  add column if not exists sender_id uuid references auth.users(id) on delete set null,
  add column if not exists sender_role text,
  add column if not exists body text,
  add column if not exists content text,
  add column if not exists has_masked_contact boolean,
  add column if not exists attachments jsonb,
  add column if not exists created_at timestamptz;

update public.messages
set body = coalesce(body, content, '')
where body is null;

update public.messages
set content = coalesce(content, body, '')
where content is null;

create or replace function public.mask_life_market_message_contact()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  original_body text;
begin
  original_body := coalesce(new.body, new.content, '');
  new.body := regexp_replace(
    original_body,
    '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}',
    '[email hidden - stay inside LifeCrew]',
    'gi'
  );
  new.body := regexp_replace(
    new.body,
    '((https?://)?(www\.)?(venmo\.com|paypal\.me|cash\.app|cashapp\.com|zellepay\.com)/[^[:space:]]+)',
    '[off-platform payment link hidden - stay inside LifeCrew]',
    'gi'
  );
  new.body := regexp_replace(
    new.body,
    '([+]?[[:space:].-]*1[[:space:].-]*)?(\(?[0-9]{3}\)?[[:space:].-]*)[0-9]{3}[[:space:].-]*[0-9]{4}',
    '[phone hidden - stay inside LifeCrew]',
    'g'
  );
  new.body := regexp_replace(
    new.body,
    '\m(venmo|zelle|cash[[:space:]]*app|cashapp|paypal)\M',
    '[off-platform payment service hidden - stay inside LifeCrew]',
    'gi'
  );
  new.body := regexp_replace(
    new.body,
    '(^|[^A-Za-z0-9._%+-])@[A-Za-z0-9][A-Za-z0-9._-]{1,}',
    E'\\1[off-platform handle hidden - stay inside LifeCrew]',
    'gi'
  );
  new.body := regexp_replace(
    new.body,
    '(^|[^A-Za-z0-9_])\$[A-Za-z][A-Za-z0-9_]{2,}',
    E'\\1[off-platform handle hidden - stay inside LifeCrew]',
    'gi'
  );
  new.content := new.body;
  new.has_masked_contact := coalesce(new.has_masked_contact, false)
    or new.body is distinct from original_body;
  return new;
end;
$$;

drop trigger if exists mask_life_market_message_contact on public.messages;
create trigger mask_life_market_message_contact
  before insert on public.messages
  for each row execute function public.mask_life_market_message_contact();

create table if not exists public.reviews (
  id text primary key,
  booking_id uuid not null references public.bookings(id) on delete cascade,
  booking_code text not null,
  customer_id uuid not null references auth.users(id) on delete cascade,
  provider_id text not null references public.pros(id) on delete cascade,
  reviewer_name text not null,
  rating integer not null check (rating between 1 and 5),
  service text not null,
  comment text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (booking_id)
);

alter table public.reviews
  add column if not exists id text,
  add column if not exists booking_id uuid,
  add column if not exists booking_code text,
  add column if not exists customer_id uuid,
  add column if not exists provider_id text,
  add column if not exists reviewer_name text,
  add column if not exists rating integer,
  add column if not exists service text,
  add column if not exists comment text,
  add column if not exists created_at timestamptz,
  add column if not exists updated_at timestamptz;

create table if not exists public.notifications (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null default '',
  metadata jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.notifications
  add column if not exists id text,
  add column if not exists user_id uuid,
  add column if not exists type text,
  add column if not exists title text,
  add column if not exists body text,
  add column if not exists metadata jsonb,
  add column if not exists read_at timestamptz,
  add column if not exists created_at timestamptz;

create table if not exists public.saved_addresses (
  id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  label text not null,
  street text not null,
  city text not null,
  zip text not null check (
    case
      when zip ~ '^[0-9]{5}$' then zip::integer between 90001 and 96162
      else false
    end
  ),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.saved_addresses
  add column if not exists id text,
  add column if not exists user_id uuid,
  add column if not exists label text,
  add column if not exists street text,
  add column if not exists city text,
  add column if not exists zip text,
  add column if not exists is_default boolean,
  add column if not exists created_at timestamptz,
  add column if not exists updated_at timestamptz;

create index if not exists index_bookings_customer_status
  on public.bookings(customer_id, status);
create index if not exists index_bookings_provider_status
  on public.bookings(provider_id, status);
create index if not exists index_messages_booking_created
  on public.messages(booking_id, created_at);
create index if not exists index_pros_zip_codes
  on public.pros using gin(zip_codes);
create index if not exists index_pros_category
  on public.pros(category);
create index if not exists index_reviews_provider_created
  on public.reviews(provider_id, created_at desc);
create index if not exists index_notifications_user_created
  on public.notifications(user_id, created_at desc);
create index if not exists index_saved_addresses_user
  on public.saved_addresses(user_id);
create unique index if not exists index_pros_user_id
  on public.pros(user_id) where user_id is not null;

update public.pros as pro
set badge_baseline_completed_jobs = greatest(
      coalesce(pro.completed_jobs, 0) - booking_stats.actual_completed_jobs,
      0
    ),
    badge_baseline_cancelled_jobs = greatest(
      coalesce(pro.cancelled_jobs, 0) - booking_stats.actual_cancelled_jobs,
      0
    )
from (
  select
    profiles.id,
    count(bookings.id) filter (where bookings.status = 'completed')::integer as actual_completed_jobs,
    count(bookings.id) filter (where bookings.status = 'cancelled')::integer as actual_cancelled_jobs
  from public.pros as profiles
  left join public.bookings as bookings
    on bookings.provider_id::text = profiles.id::text
  group by profiles.id
) as booking_stats
where pro.id::text = booking_stats.id::text
  and (
    pro.badge_baseline_completed_jobs is null
    or pro.badge_baseline_cancelled_jobs is null
  );

update public.pros as pro
set badge_baseline_review_count = greatest(
      coalesce(pro.review_count, 0) - review_stats.actual_review_count,
      0
    ),
    badge_baseline_rating = case
      when greatest(coalesce(pro.review_count, 0) - review_stats.actual_review_count, 0) > 0
      then greatest(
        0,
        least(
          5,
          (
            coalesce(pro.rating, 5) * coalesce(pro.review_count, 0)
            - review_stats.actual_rating_total
          ) / greatest(coalesce(pro.review_count, 0) - review_stats.actual_review_count, 0)
        )
      )
      else coalesce(pro.rating, 5)
    end
from (
  select
    profiles.id,
    count(reviews.id)::integer as actual_review_count,
    coalesce(sum(reviews.rating), 0) as actual_rating_total
  from public.pros as profiles
  left join public.reviews as reviews
    on reviews.provider_id::text = profiles.id::text
  group by profiles.id
) as review_stats
where pro.id::text = review_stats.id::text
  and (
    pro.badge_baseline_review_count is null
    or pro.badge_baseline_rating is null
  );

alter table public.pros
  alter column badge_baseline_completed_jobs set default 0,
  alter column badge_baseline_completed_jobs set not null,
  alter column badge_baseline_cancelled_jobs set default 0,
  alter column badge_baseline_cancelled_jobs set not null,
  alter column badge_baseline_review_count set default 0,
  alter column badge_baseline_review_count set not null,
  alter column badge_baseline_rating set default 5,
  alter column badge_baseline_rating set not null;

do $$
begin
  if exists (
    select 1 from pg_publication where pubname = 'supabase_realtime'
  ) and not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'messages'
  ) then
    execute 'alter publication supabase_realtime add table public.messages';
  end if;
end
$$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'profiles_role_check'
      and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_role_check
      check (role in ('customer', 'pro', 'admin'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bookings_payment_status_check'
      and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_payment_status_check
      check (payment_status in (
      'pending',
      'paid',
      'captured',
        'authorization_held',
        'pending_customer_sign_off',
        'released_to_pro',
        'refunded'
      ));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'pros_badge_tier_check'
      and conrelid = 'public.pros'::regclass
  ) then
    alter table public.pros
      add constraint pros_badge_tier_check
      check (badge_tier in ('none', 'bronze', 'silver', 'gold'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'pros_trust_score_check'
      and conrelid = 'public.pros'::regclass
  ) then
    alter table public.pros
      add constraint pros_trust_score_check
      check (trust_score between 0 and 100);
  end if;
end
$$;

create or replace function public.recalculate_life_market_pro_badge(p_pro_id text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  pro_row public.pros%rowtype;
  completed_count integer := 0;
  cancelled_count integer := 0;
  actual_review_count integer := 0;
  actual_rating_total numeric := 0;
  review_total integer := 0;
  average_rating numeric := 0;
  issue_rate numeric := 0;
  profile_verified boolean := false;
  cslb_required boolean := false;
  next_tier text := 'none';
  next_score integer := 0;
begin
  select * into pro_row from public.pros where id::text = p_pro_id::text;
  if not found then
    return;
  end if;

  select
    count(*) filter (where status = 'completed')::integer,
    count(*) filter (where status = 'cancelled')::integer
  into completed_count, cancelled_count
  from public.bookings
  where provider_id::text = p_pro_id::text
    and status in ('completed', 'cancelled');

  completed_count := completed_count + pro_row.badge_baseline_completed_jobs;
  cancelled_count := cancelled_count + pro_row.badge_baseline_cancelled_jobs;

  select count(*)::integer, coalesce(sum(rating), 0)
  into actual_review_count, actual_rating_total
  from public.reviews
  where provider_id::text = p_pro_id::text;

  review_total := pro_row.badge_baseline_review_count + actual_review_count;
  if review_total > 0 then
    average_rating := (
      pro_row.badge_baseline_rating * pro_row.badge_baseline_review_count
      + actual_rating_total
    ) / review_total;
  else
    average_rating := coalesce(pro_row.rating, 5);
  end if;

  if completed_count + cancelled_count > 0 then
    issue_rate := cancelled_count::numeric / (completed_count + cancelled_count);
  end if;

  cslb_required := pro_row.category in ('hvac', 'plumbing', 'electrical');
  profile_verified := pro_row.status = 'approved'
    and pro_row.insurance_verified
    and (
      not cslb_required
      or (
        pro_row.cslb_verified
        and nullif(trim(pro_row.cslb_license_number), '') is not null
      )
    );

  next_score := round(
    least(completed_count::numeric / 75, 1) * 30
    + (least(greatest(average_rating, 0), 5) / 5) * 25
    + greatest(0, 1 - issue_rate / 0.2) * 20
    + case when pro_row.status = 'approved' and pro_row.insurance_verified then 15 else 0 end
    + case when not cslb_required or (
      pro_row.cslb_verified
      and nullif(trim(pro_row.cslb_license_number), '') is not null
    ) then 5 else 0 end
    + least(review_total::numeric / 25, 1) * 5
  )::integer;

  if completed_count >= 75
    and average_rating >= 4.8
    and review_total >= 25
    and issue_rate <= 0.03
    and profile_verified then
    next_tier := 'gold';
  elsif completed_count >= 25
    and average_rating >= 4.6
    and review_total >= 10
    and issue_rate <= 0.08
    and profile_verified then
    next_tier := 'silver';
  elsif completed_count >= 5
    and average_rating >= 4.3
    and review_total >= 2
    and issue_rate <= 0.15
    and profile_verified then
    next_tier := 'bronze';
  end if;

  update public.pros
  set completed_jobs = completed_count,
      cancelled_jobs = cancelled_count,
      review_count = review_total,
      rating = average_rating,
      badge_tier = next_tier,
      trust_score = greatest(0, least(next_score, 100)),
      updated_at = now()
  where id::text = p_pro_id::text;
end;
$$;

revoke all on function public.recalculate_life_market_pro_badge(text)
  from public, anon, authenticated;

create or replace function public.handle_life_market_booking_badge_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    perform public.recalculate_life_market_pro_badge(old.provider_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.provider_id::text is distinct from new.provider_id::text then
    perform public.recalculate_life_market_pro_badge(old.provider_id);
  end if;
  perform public.recalculate_life_market_pro_badge(new.provider_id);
  return new;
end;
$$;

create or replace function public.handle_life_market_review_badge_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    perform public.recalculate_life_market_pro_badge(old.provider_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and old.provider_id::text is distinct from new.provider_id::text then
    perform public.recalculate_life_market_pro_badge(old.provider_id);
  end if;
  perform public.recalculate_life_market_pro_badge(new.provider_id);
  return new;
end;
$$;

create or replace function public.handle_life_market_pro_badge_profile_update()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.recalculate_life_market_pro_badge(new.id);
  return new;
end;
$$;

revoke all on function public.handle_life_market_booking_badge_update()
  from public, anon, authenticated;
revoke all on function public.handle_life_market_review_badge_update()
  from public, anon, authenticated;
revoke all on function public.handle_life_market_pro_badge_profile_update()
  from public, anon, authenticated;

drop trigger if exists recalculate_pro_badge_from_booking on public.bookings;
create trigger recalculate_pro_badge_from_booking
  after insert or update of provider_id, status or delete on public.bookings
  for each row execute function public.handle_life_market_booking_badge_update();

drop trigger if exists recalculate_pro_badge_from_review on public.reviews;
create trigger recalculate_pro_badge_from_review
  after insert or update of provider_id, rating or delete on public.reviews
  for each row execute function public.handle_life_market_review_badge_update();

drop trigger if exists recalculate_pro_badge_from_profile on public.pros;
create trigger recalculate_pro_badge_from_profile
  after insert or update of category, status, insurance_verified, cslb_verified, cslb_license_number
  on public.pros
  for each row execute function public.handle_life_market_pro_badge_profile_update();

do $$
declare
  pro_row record;
begin
  for pro_row in select id from public.pros loop
    perform public.recalculate_life_market_pro_badge(pro_row.id);
  end loop;
end
$$;

create or replace function public.handle_life_market_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do update
    set email = excluded.email;
  return new;
end;
$$;

insert into public.profiles (id, email, full_name)
select
  users.id,
  users.email,
  coalesce(users.raw_user_meta_data ->> 'full_name', '')
from auth.users as users
on conflict (id) do nothing;

drop trigger if exists on_life_market_auth_user_created on auth.users;
create trigger on_life_market_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_life_market_new_user();

create or replace function public.is_life_market_admin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.profiles
    where id::text = auth.uid()::text and role = 'admin'
  );
$$;

revoke all on function public.is_life_market_admin() from public;
grant execute on function public.is_life_market_admin() to anon, authenticated;

create or replace function public.prevent_self_role_escalation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.role is distinct from old.role
    and not public.is_life_market_admin() then
    raise exception 'Only a platform admin can change account roles.';
  end if;
  return new;
end;
$$;

revoke all on function public.prevent_self_role_escalation() from public, anon, authenticated;
drop trigger if exists prevent_self_role_escalation on public.profiles;
create trigger prevent_self_role_escalation
  before update of role on public.profiles
  for each row execute function public.prevent_self_role_escalation();

create or replace function public.protect_booking_ownership_and_financials()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if current_user = 'service_role' or public.is_life_market_admin() then
    return new;
  end if;

  if new.code is distinct from old.code
    or new.customer_id is distinct from old.customer_id
    or new.provider_id is distinct from old.provider_id then
    raise exception 'Booking ownership and assignment cannot be changed by participants.'
      using errcode = '42501';
  end if;

  if row(
    new.total_amount,
    new.base_amount,
    new.addons_amount,
    new.platform_fee,
    new.protection_fee,
    new.pro_payout,
    new.payment_status,
    new.cancelled_at,
    new.cancelled_by,
    new.cancellation_fee,
    new.refunded_at,
    new.stripe_payment_intent_id,
    new.stripe_checkout_session_id
  ) is distinct from row(
    old.total_amount,
    old.base_amount,
    old.addons_amount,
    old.platform_fee,
    old.protection_fee,
    old.pro_payout,
    old.payment_status,
    old.cancelled_at,
    old.cancelled_by,
    old.cancellation_fee,
    old.refunded_at,
    old.stripe_payment_intent_id,
    old.stripe_checkout_session_id
  ) then
    raise exception 'Payment authorization and payout fields can only be changed by the platform.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists protect_booking_ownership_and_financials on public.bookings;
create trigger protect_booking_ownership_and_financials
  before update on public.bookings
  for each row execute function public.protect_booking_ownership_and_financials();

alter table public.profiles enable row level security;
alter table public.pros enable row level security;
alter table public.bookings enable row level security;
alter table public.messages enable row level security;
alter table public.reviews enable row level security;
alter table public.notifications enable row level security;
alter table public.saved_addresses enable row level security;

do $$
declare
  policy_row record;
begin
  for policy_row in
    select schemaname, tablename, policyname
    from pg_policies
    where schemaname = 'public'
      and tablename in (
        'profiles', 'pros', 'bookings', 'messages',
        'reviews', 'notifications', 'saved_addresses'
      )
  loop
    execute format(
      'drop policy %I on %I.%I',
      policy_row.policyname,
      policy_row.schemaname,
      policy_row.tablename
    );
  end loop;
end
$$;

revoke all on public.profiles, public.pros, public.bookings, public.messages,
  public.reviews, public.notifications, public.saved_addresses from public, anon, authenticated;

grant select on public.pros to anon, authenticated;
grant select, insert (id, email, full_name),
  update (full_name, default_zip, phone, avatar_url, role)
  on public.profiles to authenticated;
create index if not exists index_pros_user_id on public.pros(user_id);
grant insert, update, delete on public.pros to authenticated;
grant select, insert, update on public.bookings to authenticated;
grant select, insert on public.messages to authenticated;
grant select, insert, update, delete on public.reviews to authenticated;
grant select, insert, update, delete on public.notifications to authenticated;
grant select, insert, update, delete on public.saved_addresses to authenticated;

drop policy if exists "Profiles are visible to their owner and admins" on public.profiles;
create policy "Profiles are visible to their owner and admins"
  on public.profiles for select to authenticated
  using (id::text = auth.uid()::text or public.is_life_market_admin());
drop policy if exists "Users create their own customer profile" on public.profiles;
create policy "Users create their own customer profile"
  on public.profiles for insert to authenticated
  with check (
    id::text = auth.uid()::text
    and role = 'customer'
  );
drop policy if exists "Users update their own profile" on public.profiles;
create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id::text = auth.uid()::text)
  with check (id::text = auth.uid()::text);
drop policy if exists "Admins update profile roles" on public.profiles;
create policy "Admins update profile roles"
  on public.profiles for update to authenticated
  using (public.is_life_market_admin())
  with check (public.is_life_market_admin());

drop policy if exists "Approved pros are public" on public.pros;
create policy "Approved pros are public"
  on public.pros for select to anon, authenticated
  using (
    status = 'approved'
    or user_id::text = auth.uid()::text
    or public.is_life_market_admin()
  );
drop policy if exists "Pros submit their own pending profile" on public.pros;
create policy "Pros submit their own pending profile"
  on public.pros for insert to authenticated
  with check (user_id::text = auth.uid()::text and status = 'pending');
drop policy if exists "Pros update their own pending profile" on public.pros;
create policy "Pros update their own pending profile"
  on public.pros for update to authenticated
  using (user_id::text = auth.uid()::text and status = 'pending')
  with check (user_id::text = auth.uid()::text and status = 'pending');
drop policy if exists "Admins manage pro profiles" on public.pros;
create policy "Admins manage pro profiles"
  on public.pros for all to authenticated
  using (public.is_life_market_admin())
  with check (public.is_life_market_admin());

drop policy if exists "Booking participants and admins read bookings" on public.bookings;
create policy "Booking participants and admins read bookings"
  on public.bookings for select to authenticated
  using (
    customer_id::text = auth.uid()::text
    or exists (
      select 1 from public.pros
      where pros.id::text = bookings.provider_id::text
        and pros.user_id::text = auth.uid()::text
    )
    or public.is_life_market_admin()
  );
drop policy if exists "Customers create their own bookings" on public.bookings;
create policy "Customers create their own bookings"
  on public.bookings for insert to authenticated
  with check (customer_id::text = auth.uid()::text);
drop policy if exists "Booking participants and admins update bookings" on public.bookings;
create policy "Booking participants and admins update bookings"
  on public.bookings for update to authenticated
  using (
    customer_id::text = auth.uid()::text
    or exists (
      select 1 from public.pros
      where pros.id::text = bookings.provider_id::text
        and pros.user_id::text = auth.uid()::text
    )
    or public.is_life_market_admin()
  )
  with check (
    customer_id::text = auth.uid()::text
    or exists (
      select 1 from public.pros
      where pros.id::text = bookings.provider_id::text
        and pros.user_id::text = auth.uid()::text
    )
    or public.is_life_market_admin()
  );

drop policy if exists "Booking participants and admins read messages" on public.messages;
drop policy if exists "Booking participants read messages" on public.messages;
create policy "Booking participants read messages"
  on public.messages for select to authenticated
  using (
    exists (
      select 1 from public.bookings
      where bookings.id::text = messages.booking_id::text
        and (
          bookings.customer_id::text = auth.uid()::text
          or exists (
            select 1 from public.pros
            where pros.id::text = bookings.provider_id::text
              and pros.user_id::text = auth.uid()::text
          )
        )
    )
  );
drop policy if exists "Participants send messages as themselves" on public.messages;
create policy "Participants send messages as themselves"
  on public.messages for insert to authenticated
  with check (
    messages.sender_id::text = auth.uid()::text
    and exists (
      select 1 from public.bookings
      where bookings.id::text = messages.booking_id::text
        and (
          (
            messages.sender_role = 'customer'
            and bookings.customer_id::text = auth.uid()::text
          )
          or (
            messages.sender_role = 'pro'
            and exists (
              select 1 from public.pros
              where pros.id::text = bookings.provider_id::text
                and pros.user_id::text = auth.uid()::text
            )
          )
        )
    )
  );

drop policy if exists "Booking participants and admins read reviews" on public.reviews;
create policy "Booking participants and admins read reviews"
  on public.reviews for select to authenticated
  using (
    customer_id::text = auth.uid()::text
    or exists (
      select 1 from public.pros
      where pros.id::text = reviews.provider_id::text
        and pros.user_id::text = auth.uid()::text
    )
    or public.is_life_market_admin()
  );
drop policy if exists "Customers review their completed bookings" on public.reviews;
create policy "Customers review their completed bookings"
  on public.reviews for insert to authenticated
  with check (
    customer_id::text = auth.uid()::text
    and exists (
      select 1 from public.bookings
      where bookings.id::text = reviews.booking_id::text
        and bookings.code::text = reviews.booking_code::text
        and bookings.customer_id::text = auth.uid()::text
        and bookings.provider_id::text = reviews.provider_id::text
        and bookings.status = 'completed'
    )
  );
drop policy if exists "Customers update their own completed booking reviews" on public.reviews;
create policy "Customers update their own completed booking reviews"
  on public.reviews for update to authenticated
  using (customer_id::text = auth.uid()::text)
  with check (
    customer_id::text = auth.uid()::text
    and exists (
      select 1 from public.bookings
      where bookings.id::text = reviews.booking_id::text
        and bookings.code::text = reviews.booking_code::text
        and bookings.customer_id::text = auth.uid()::text
        and bookings.provider_id::text = reviews.provider_id::text
        and bookings.status = 'completed'
    )
  );
drop policy if exists "Review owners and admins delete reviews" on public.reviews;
create policy "Review owners and admins delete reviews"
  on public.reviews for delete to authenticated
  using (customer_id::text = auth.uid()::text or public.is_life_market_admin());

drop policy if exists "Users manage their own notifications" on public.notifications;
create policy "Users manage their own notifications"
  on public.notifications for all to authenticated
  using (user_id::text = auth.uid()::text)
  with check (user_id::text = auth.uid()::text);

drop policy if exists "Users manage their own saved addresses" on public.saved_addresses;
create policy "Users manage their own saved addresses"
  on public.saved_addresses for all to authenticated
  using (user_id::text = auth.uid()::text)
  with check (user_id::text = auth.uid()::text);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'life-market-pro-verification',
  'life-market-pro-verification',
  false,
  5242880,
  array['image/jpeg']
)
on conflict (id) do update
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg'];

drop policy if exists "Pro owners and admins read verification photos" on storage.objects;
create policy "Pro owners and admins read verification photos"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'life-market-pro-verification'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_life_market_admin()
    )
  );
drop policy if exists "Pro owners and admins upload verification photos" on storage.objects;
create policy "Pro owners and admins upload verification photos"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'life-market-pro-verification'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_life_market_admin()
    )
  );
drop policy if exists "Pro owners and admins update verification photos" on storage.objects;
create policy "Pro owners and admins update verification photos"
  on storage.objects for update to authenticated
  using (
    bucket_id = 'life-market-pro-verification'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_life_market_admin()
    )
  )
  with check (
    bucket_id = 'life-market-pro-verification'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_life_market_admin()
    )
  );
drop policy if exists "Pro owners and admins delete verification photos" on storage.objects;
create policy "Pro owners and admins delete verification photos"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'life-market-pro-verification'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_life_market_admin()
    )
  );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'life-market-pro-avatars',
  'life-market-pro-avatars',
  true,
  5242880,
  array['image/jpeg']
)
on conflict (id) do update
set public = true,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg'];

drop policy if exists "Public can read Pro avatars" on storage.objects;
create policy "Public can read Pro avatars"
  on storage.objects for select to anon, authenticated
  using (bucket_id = 'life-market-pro-avatars');
drop policy if exists "Admins manage Pro avatars" on storage.objects;
create policy "Admins manage Pro avatars"
  on storage.objects for all to authenticated
  using (
    bucket_id = 'life-market-pro-avatars'
    and public.is_life_market_admin()
  )
  with check (
    bucket_id = 'life-market-pro-avatars'
    and public.is_life_market_admin()
  );
