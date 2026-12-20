-- Apply after phase_v_refunded_payout_lock.sql.
alter table public.bookings
  add column if not exists original_commission_amount numeric(10,2);

update public.bookings
set original_commission_amount = commission_amount
where original_commission_amount is null
  and commission_amount is not null;

alter table public.pros
  add column if not exists background_check_completed_at date;

create or replace function public.record_pro_background_check_date()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.background_check_status = 'clear' then
    if tg_op = 'INSERT' or old.background_check_status is distinct from new.background_check_status then
      new.background_check_completed_at := coalesce(new.background_check_completed_at, current_date);
    end if;
  else
    new.background_check_completed_at := null;
  end if;
  return new;
end;
$$;
drop trigger if exists pros_record_background_check_date on public.pros;
create trigger pros_record_background_check_date
  before insert or update on public.pros
  for each row execute function public.record_pro_background_check_date();
revoke all on function public.record_pro_background_check_date() from public, anon, authenticated;

create table if not exists public.disputes (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings(id) on delete cascade,
  opened_by uuid not null references auth.users(id) on delete restrict,
  opened_by_role text not null check (opened_by_role in ('customer', 'pro')),
  reason text not null,
  description text not null check (length(btrim(description)) between 10 and 5000),
  timestamp_notes text not null default '' check (length(timestamp_notes) <= 2000),
  exceptional_case boolean not null default false,
  exceptional_reason text not null default '' check (length(exceptional_reason) <= 2000),
  selected_message_ids uuid[] not null default '{}',
  status text not null default 'Submitted'
    check (status in (
      'Submitted', 'Under Review', 'Needs Info', 'External Chargeback',
      'Resolved (Refunded / Adjusted)', 'Dismissed'
    )),
  decision text check (decision in ('full_refund', 'partial_refund', 'dismissed')),
  decision_notes text,
  refund_amount_cents integer check (refund_amount_cents is null or refund_amount_cents > 0),
  appeal_count integer not null default 0 check (appeal_count between 0 and 1),
  resolved_by uuid references auth.users(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, booking_id),
  check (not exceptional_case or length(btrim(exceptional_reason)) >= 40)
);

create index if not exists disputes_booking_created_idx
  on public.disputes (booking_id, created_at desc);
create index if not exists disputes_status_created_idx
  on public.disputes (status, created_at desc);
create unique index if not exists disputes_one_open_case_per_booking
  on public.disputes (booking_id)
  where status in ('Submitted', 'Under Review', 'Needs Info', 'External Chargeback');

create table if not exists public.dispute_activity (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null check (actor_role in ('customer', 'pro', 'admin', 'system')),
  activity_type text not null check (activity_type in (
    'case_opened', 'message', 'status_changed', 'decision', 'appeal'
  )),
  body text not null default '' check (length(body) <= 5000),
  occurred_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists dispute_activity_timeline_idx
  on public.dispute_activity (dispute_id, created_at);

create table if not exists public.dispute_evidence (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null references public.disputes(id) on delete cascade,
  uploaded_by uuid not null references auth.users(id) on delete restrict,
  file_path text not null unique,
  file_name text not null check (length(file_name) between 1 and 255),
  mime_type text not null check (mime_type in ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  file_size_bytes integer not null check (file_size_bytes between 1 and 10485760),
  created_at timestamptz not null default now()
);
create index if not exists dispute_evidence_timeline_idx
  on public.dispute_evidence (dispute_id, created_at);

create table if not exists public.dispute_chat_snapshots (
  id uuid primary key default gen_random_uuid(),
  dispute_id uuid not null,
  booking_id uuid not null,
  source_message_id uuid not null,
  captured_by uuid not null references auth.users(id) on delete restrict,
  snapshot_sender_role text not null check (snapshot_sender_role in ('customer', 'pro')),
  snapshot_content text not null,
  message_created_at timestamptz not null,
  attachment_refs jsonb not null default '[]'::jsonb,
  captured_at timestamptz not null default now(),
  foreign key (dispute_id, booking_id)
    references public.disputes(id, booking_id) on delete cascade,
  unique (dispute_id, source_message_id)
);
create index if not exists dispute_chat_snapshots_timeline_idx
  on public.dispute_chat_snapshots (dispute_id, message_created_at, captured_at);

create or replace function public.can_access_dispute_id(p_dispute_id text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.disputes d
    join public.bookings b on b.id = d.booking_id
    where d.id::text = p_dispute_id
      and (
        b.customer_id = auth.uid()
        or exists (
          select 1 from public.pros p
          where p.id::text = b.provider_id::text and p.user_id = auth.uid()
        )
        or public.is_life_market_admin()
      )
  );
$$;

create or replace function public.dispute_opening_window_allows(p_booking_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  b public.bookings%rowtype;
  appointment_at timestamptz;
  appointment_date date;
  appointment_slot text;
begin
  select * into b from public.bookings where id = p_booking_id;
  if not found then return false; end if;
  appointment_date := coalesce(b.accepted_date, b.preferred_date, b.service_date);
  appointment_slot := lower(coalesce(b.accepted_time_slot, b.preferred_time_slot, 'morning'));
  appointment_at := timezone(
    'America/Los_Angeles',
    appointment_date::timestamp + case appointment_slot
      when 'afternoon' then interval '12 hours'
      when 'evening' then interval '16 hours'
      else interval '8 hours'
    end
  );
  return now() >= appointment_at and now() <= appointment_at + interval '72 hours';
end;
$$;

create or replace function public.dispute_participant_role(p_booking_id uuid)
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select case
    when b.customer_id = auth.uid() then 'customer'
    when exists (
      select 1 from public.pros p
      where p.id::text = b.provider_id::text and p.user_id = auth.uid()
    ) then 'pro'
    else null
  end
  from public.bookings b
  where b.id = p_booking_id;
$$;

create or replace function public.add_dispute_opened_event()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.dispute_activity (dispute_id, actor_id, actor_role, activity_type, body)
  values (new.id, new.opened_by, new.opened_by_role, 'case_opened', 'Dispute submitted.');
  return new;
end;
$$;
drop trigger if exists dispute_opened_event on public.disputes;
create trigger dispute_opened_event after insert on public.disputes
  for each row execute function public.add_dispute_opened_event();

create or replace function public.snapshot_dispute_chat_messages()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare found_messages integer;
begin
  if cardinality(new.selected_message_ids) = 0 then return new; end if;
  select count(*) into found_messages
  from public.messages m
  where m.booking_id = new.booking_id
    and m.id = any(new.selected_message_ids);
  if found_messages <> cardinality(new.selected_message_ids) then
    raise exception 'One or more selected messages do not belong to this booking.';
  end if;

  insert into public.dispute_chat_snapshots (
    dispute_id, booking_id, source_message_id, captured_by,
    snapshot_sender_role, snapshot_content, message_created_at, attachment_refs
  )
  select
    new.id,
    new.booking_id,
    m.id,
    new.opened_by,
    m.sender_role,
    coalesce(nullif(m.body, ''), m.content, ''),
    m.created_at,
    coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', a.value ->> 'id',
        'file_name', coalesce(a.value ->> 'fileName', a.value ->> 'file_name'),
        'mime_type', coalesce(a.value ->> 'mimeType', a.value ->> 'mime_type')
      ))
      from jsonb_array_elements(
        case when jsonb_typeof(m.attachments) = 'array' then m.attachments else '[]'::jsonb end
      ) as a(value)
    ), '[]'::jsonb)
  from public.messages m
  where m.booking_id = new.booking_id
    and m.id = any(new.selected_message_ids);
  return new;
end;
$$;
drop trigger if exists dispute_snapshot_selected_messages on public.disputes;
create trigger dispute_snapshot_selected_messages after insert on public.disputes
  for each row execute function public.snapshot_dispute_chat_messages();

create or replace function public.prevent_dispute_chat_snapshot_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Dispute chat snapshots are immutable.';
end;
$$;
drop trigger if exists dispute_chat_snapshots_are_immutable on public.dispute_chat_snapshots;
create trigger dispute_chat_snapshots_are_immutable
  before update or delete on public.dispute_chat_snapshots
  for each row execute function public.prevent_dispute_chat_snapshot_mutation();

create or replace function public.update_dispute_timestamp()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists disputes_set_updated_at on public.disputes;
create trigger disputes_set_updated_at before update on public.disputes
  for each row execute function public.update_dispute_timestamp();

alter table public.disputes enable row level security;
alter table public.dispute_activity enable row level security;
alter table public.dispute_evidence enable row level security;
alter table public.dispute_chat_snapshots enable row level security;
revoke all on public.disputes, public.dispute_activity, public.dispute_evidence,
  public.dispute_chat_snapshots from public, anon, authenticated;
grant select on public.disputes to authenticated;
grant insert (
  booking_id, opened_by, opened_by_role, reason, description, timestamp_notes,
  exceptional_case, exceptional_reason, selected_message_ids
) on public.disputes to authenticated;
grant select on public.dispute_activity to authenticated;
grant insert (dispute_id, actor_id, actor_role, activity_type, body, occurred_at)
  on public.dispute_activity to authenticated;
grant select on public.dispute_evidence to authenticated;
grant insert (dispute_id, uploaded_by, file_path, file_name, mime_type, file_size_bytes)
  on public.dispute_evidence to authenticated;
grant select on public.dispute_chat_snapshots to authenticated;
grant select, insert, update on public.disputes, public.dispute_activity, public.dispute_evidence,
  public.dispute_chat_snapshots to service_role;

drop policy if exists "Dispute participants and admins read cases" on public.disputes;
create policy "Dispute participants and admins read cases"
  on public.disputes for select to authenticated
  using (public.can_access_dispute_id(id::text));
drop policy if exists "Participants open their own eligible dispute" on public.disputes;
create policy "Participants open their own eligible dispute"
  on public.disputes for insert to authenticated
  with check (
    opened_by = auth.uid()
    and opened_by_role = public.dispute_participant_role(booking_id)
    and (
      (opened_by_role = 'customer' and reason in (
        'No-show', 'Incomplete work', 'Damage / quality issue', 'Overcharge / scope mismatch'
      ))
      or (opened_by_role = 'pro' and reason in (
        'Client no-show / lockout', 'Late cancellation dispute', 'Unpaid extra scope', 'Chargeback defense'
      ))
    )
    and (
      public.dispute_opening_window_allows(booking_id)
      or (exceptional_case and length(btrim(exceptional_reason)) >= 40)
    )
  );

drop policy if exists "Dispute participants and admins read activity" on public.dispute_activity;
create policy "Dispute participants and admins read activity"
  on public.dispute_activity for select to authenticated
  using (public.can_access_dispute_id(dispute_id::text));
drop policy if exists "Participants add case messages" on public.dispute_activity;
create policy "Participants add case messages"
  on public.dispute_activity for insert to authenticated
  with check (
    actor_id = auth.uid()
    and actor_role = public.dispute_participant_role((
      select d.booking_id from public.disputes d where d.id = dispute_activity.dispute_id
    ))
    and activity_type = 'message'
    and public.can_access_dispute_id(dispute_id::text)
    and exists (
      select 1 from public.disputes d
      where d.id = dispute_activity.dispute_id
        and d.status in ('Submitted', 'Under Review', 'Needs Info', 'External Chargeback')
        and (
          public.dispute_participant_role(d.booking_id) = d.opened_by_role
          or d.status = 'Needs Info'
          or now() <= d.created_at + interval '48 hours'
        )
    )
  );

drop policy if exists "Dispute participants and admins read evidence" on public.dispute_evidence;
create policy "Dispute participants and admins read evidence"
  on public.dispute_evidence for select to authenticated
  using (public.can_access_dispute_id(dispute_id::text));
drop policy if exists "Dispute participants and admins read chat snapshots" on public.dispute_chat_snapshots;
create policy "Dispute participants and admins read chat snapshots"
  on public.dispute_chat_snapshots for select to authenticated
  using (
    booking_id = (select d.booking_id from public.disputes d where d.id = dispute_chat_snapshots.dispute_id)
    and public.can_access_dispute_id(dispute_id::text)
  );
drop policy if exists "Participants attach case evidence" on public.dispute_evidence;
create policy "Participants attach case evidence"
  on public.dispute_evidence for insert to authenticated
  with check (
    uploaded_by = auth.uid()
    and public.can_access_dispute_id(dispute_id::text)
    and exists (
      select 1 from public.disputes d
      where d.id = dispute_evidence.dispute_id
        and (
          (
            d.status in ('Submitted', 'Under Review', 'Needs Info', 'External Chargeback')
            and (
              public.dispute_participant_role(d.booking_id) = d.opened_by_role
              or d.status = 'Needs Info'
              or now() <= d.created_at + interval '48 hours'
            )
          )
          or (d.status in ('Resolved (Refunded / Adjusted)', 'Dismissed') and d.appeal_count = 0)
        )
    )
    and file_path like dispute_id::text || '/' || auth.uid()::text || '/%'
  );

create or replace function public.admin_update_dispute(
  p_dispute_id uuid,
  p_admin_id uuid,
  p_status text,
  p_decision text,
  p_note text,
  p_refund_amount_cents integer
) returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  d public.disputes%rowtype;
  activity_kind text;
begin
  select * into d from public.disputes where id = p_dispute_id for update;
  if not found then raise exception 'Dispute not found.'; end if;
  if d.status in ('Resolved (Refunded / Adjusted)', 'Dismissed') then
    raise exception 'Finalized disputes cannot be changed; submit a single appeal with new evidence.';
  end if;
  if p_status not in (
    'Under Review', 'Needs Info', 'External Chargeback',
    'Resolved (Refunded / Adjusted)', 'Dismissed'
  ) then raise exception 'Invalid dispute status.'; end if;
  if p_decision is not null and p_decision not in ('full_refund', 'partial_refund', 'dismissed') then
    raise exception 'Invalid dispute decision.';
  end if;
  if length(btrim(coalesce(p_note, ''))) < 10 or length(p_note) > 2000 then
    raise exception 'Decision notes must contain 10 to 2000 characters.';
  end if;
  if p_status = 'External Chargeback' and p_decision is not null then
    raise exception 'External chargeback cases cannot be resolved with a platform refund.';
  end if;
  if p_status in ('Resolved (Refunded / Adjusted)', 'Dismissed') and p_decision is null then
    raise exception 'A final decision is required.';
  end if;
  if p_decision = 'dismissed' and p_status <> 'Dismissed' then
    raise exception 'Dismiss decisions must use the Dismissed status.';
  end if;
  if p_decision in ('full_refund', 'partial_refund')
    and p_status <> 'Resolved (Refunded / Adjusted)' then
    raise exception 'Refund decisions must use the resolved status.';
  end if;
  if (p_decision = 'partial_refund' and (p_refund_amount_cents is null or p_refund_amount_cents <= 0))
    or (p_decision in ('full_refund', 'dismissed') and p_refund_amount_cents is not null) then
    raise exception 'Refund amount does not match the decision.';
  end if;
  update public.disputes
  set status = p_status,
      decision = coalesce(p_decision, decision),
      decision_notes = p_note,
      refund_amount_cents = case when p_decision is null then refund_amount_cents else p_refund_amount_cents end,
      resolved_by = case when p_decision is not null then p_admin_id else resolved_by end,
      resolved_at = case when p_decision is not null then now() else null end
  where id = d.id;
  activity_kind := case when p_decision is null then 'status_changed' else 'decision' end;
  insert into public.dispute_activity (dispute_id, actor_id, actor_role, activity_type, body)
  values (
    d.id, p_admin_id, 'admin', activity_kind,
    case when p_decision is null then p_status || ': ' || p_note
      else p_decision || ': ' || p_note end
  );
  return p_status;
end;
$$;

create or replace function public.appeal_dispute(
  p_dispute_id uuid,
  p_message text
) returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  d public.disputes%rowtype;
  actor_role text;
begin
  select * into d from public.disputes where id = p_dispute_id for update;
  if not found then raise exception 'Dispute not found.'; end if;
  actor_role := public.dispute_participant_role(d.booking_id);
  if actor_role is null then raise exception 'You cannot appeal this dispute.'; end if;
  if d.status not in ('Resolved (Refunded / Adjusted)', 'Dismissed') or d.appeal_count <> 0 then
    raise exception 'This dispute is not eligible for another appeal.';
  end if;
  if length(btrim(coalesce(p_message, ''))) < 10 or length(p_message) > 2000 then
    raise exception 'Appeal notes must contain 10 to 2000 characters.';
  end if;
  if not exists (
    select 1 from public.dispute_evidence e
    where e.dispute_id = d.id and e.uploaded_by = auth.uid() and e.created_at > d.resolved_at
  ) then
    raise exception 'Add new verifiable evidence before appealing.';
  end if;
  update public.disputes set status = 'Under Review', appeal_count = 1, resolved_at = null
    where id = d.id;
  insert into public.dispute_activity (dispute_id, actor_id, actor_role, activity_type, body)
    values (d.id, auth.uid(), actor_role, 'appeal', p_message);
  return 'Under Review';
end;
$$;

revoke all on function public.can_access_dispute_id(text) from public, anon;
revoke all on function public.dispute_opening_window_allows(uuid) from public, anon;
revoke all on function public.dispute_participant_role(uuid) from public, anon;
revoke all on function public.add_dispute_opened_event() from public, anon, authenticated;
revoke all on function public.snapshot_dispute_chat_messages() from public, anon, authenticated;
revoke all on function public.prevent_dispute_chat_snapshot_mutation() from public, anon, authenticated;
revoke all on function public.update_dispute_timestamp() from public, anon, authenticated;
revoke all on function public.admin_update_dispute(uuid, uuid, text, text, text, integer) from public, anon, authenticated;
revoke all on function public.appeal_dispute(uuid, text) from public, anon;
grant execute on function public.can_access_dispute_id(text) to authenticated, service_role;
grant execute on function public.dispute_opening_window_allows(uuid) to authenticated, service_role;
grant execute on function public.dispute_participant_role(uuid) to authenticated, service_role;
grant execute on function public.admin_update_dispute(uuid, uuid, text, text, text, integer) to service_role;
grant execute on function public.appeal_dispute(uuid, text) to authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'life-market-dispute-evidence',
  'life-market-dispute-evidence',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update set
  public = false,
  file_size_limit = 10485760,
  allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

drop policy if exists "Dispute participants read private evidence files" on storage.objects;
create policy "Dispute participants read private evidence files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'life-market-dispute-evidence'
    and public.can_access_dispute_id((storage.foldername(name))[1])
  );
drop policy if exists "Dispute participants upload private evidence files" on storage.objects;
create policy "Dispute participants upload private evidence files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'life-market-dispute-evidence'
    and public.can_access_dispute_id((storage.foldername(name))[1])
  );

drop policy if exists "Admins read booking messages" on public.messages;
create policy "Admins read booking messages"
  on public.messages for select to authenticated
  using (public.is_life_market_admin());

grant select, insert, update on public.bookings to service_role;

create or replace function public.finish_admin_booking_refund(
  p_operation_id uuid, p_payment_intent_id text, p_refund_id text, p_state text, p_refunded_cents integer
) returns text language plpgsql set search_path = public, pg_temp as $$
declare op public.admin_booking_refunds%rowtype; b public.bookings%rowtype;
  updated_refunded_amount numeric(10,2); commission_baseline numeric(10,2);
begin
  select * into op from public.admin_booking_refunds where id = p_operation_id for update;
  if not found or op.payment_intent_id is distinct from p_payment_intent_id then
    raise exception 'Refund operation does not match the payment.';
  end if;
  if op.state = 'failed' or (op.state = 'succeeded' and p_state <> 'failed') then return op.state; end if;
  if p_state not in ('pending', 'succeeded', 'failed') then raise exception 'Invalid refund state.'; end if;
  if op.stripe_refund_id is not null and op.stripe_refund_id is distinct from p_refund_id then
    raise exception 'Refund ID does not match the pending operation.';
  end if;
  if p_state = 'succeeded' or (p_state = 'failed' and op.state = 'succeeded') then
    select * into b from public.bookings where id = op.booking_id for update;
    if b.stripe_payment_intent_id is distinct from p_payment_intent_id
      or p_refunded_cents is null or p_refunded_cents < 0
      or p_refunded_cents > round(b.total_amount * 100) then
      raise exception 'Refund total does not match the booking.';
    end if;
    updated_refunded_amount := p_refunded_cents / 100.0;
    commission_baseline := coalesce(b.original_commission_amount, b.commission_amount, 0);
    update public.bookings
    set refunded_amount = updated_refunded_amount,
        payment_status = case when p_refunded_cents = round(b.total_amount * 100) then 'refunded'
          when payment_status = 'refunded' then 'paid' else payment_status end,
        refunded_at = case when p_refunded_cents = round(b.total_amount * 100) then now() else null end,
        original_commission_amount = commission_baseline,
        commission_amount = case
          when b.total_amount <= 0 or p_refunded_cents >= round(b.total_amount * 100) then 0
          else round(commission_baseline * (1 - updated_refunded_amount / b.total_amount), 2)
        end
    where id = b.id;
  end if;
  update public.admin_booking_refunds set state = p_state, stripe_refund_id = p_refund_id, updated_at = now() where id = op.id;
  if p_state <> 'pending' then
    insert into public.admin_audit_log (admin_user_id, action, target_type, target_id, new_value)
      values (op.admin_user_id, 'refund_' || p_state, 'booking', op.booking_id::text,
        jsonb_build_object('operation_id', op.id, 'stripe_refund_id', p_refund_id, 'refunded_cents', p_refunded_cents));
  end if;
  return p_state;
end;
$$;

revoke all on function public.finish_admin_booking_refund(uuid, text, text, text, integer) from public, anon, authenticated;
grant execute on function public.finish_admin_booking_refund(uuid, text, text, text, integer) to service_role;
