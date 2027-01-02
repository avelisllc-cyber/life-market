-- Read only: one SELECT. It changes no data and no settings.
-- How many photos are still saved as text inside the database, and where?
-- Run the whole file in the SQL Editor. No photo and no personal data is shown.
--
--   rows          = database rows that hold at least one such photo
--   photos        = number of photos
--   approx_mb     = their size inside the database
--   cannot_move   = over 5 MB, or not JPEG/PNG/WEBP/GIF (the move leaves these)

with
found (place, row_id, data) as (
  select 'chat messages', m.id::text, a.value ->> 'dataUrl'
  from public.messages m
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(m.attachments) = 'array' then m.attachments else '[]'::jsonb end) as a(value)
  union all
  select 'Pro portfolios', p.id::text, a.value ->> 'imageDataUrl'
  from public.pros p
  cross join lateral jsonb_array_elements(
    case when jsonb_typeof(p.portfolio) = 'array' then p.portfolio else '[]'::jsonb end) as a(value)
  union all
  select 'before/after proof on bookings', b.id::text,
    b.checklist_state -> 'serviceProof' -> k.kind ->> 'dataUrl'
  from public.bookings b
  cross join (values ('before'), ('after')) as k(kind)
  union all
  select 'profile pictures', p.id::text, p.avatar_url from public.profiles p
  union all
  select 'Pro pictures', p.id::text, p.avatar_url from public.pros p
  union all
  select 'job requests (leads)', l.id::text, a.value
  from public.leads l
  cross join lateral jsonb_array_elements_text(
    case when jsonb_typeof(to_jsonb(l) -> 'photo_urls') = 'array'
      then to_jsonb(l) -> 'photo_urls' else '[]'::jsonb end) as a(value)
),
text_photos as (
  select place, row_id,
    length(data) as stored_bytes,
    length(data) * 3 / 4 > 5 * 1024 * 1024
      or split_part(substr(data, 6, 60), ';', 1)
        not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif') as stuck
  from found
  where data like 'data:%'
),
places (position, place) as (
  values (1, 'chat messages'), (2, 'Pro portfolios'), (3, 'before/after proof on bookings'),
    (4, 'profile pictures'), (5, 'Pro pictures'), (6, 'job requests (leads)')
)
select
  places.place,
  count(distinct t.row_id) as rows,
  count(t.row_id) as photos,
  round(coalesce(sum(t.stored_bytes), 0) / 1048576.0, 2) as approx_mb,
  count(*) filter (where t.stuck) as cannot_move
from places
left join text_photos t on t.place = places.place
group by places.position, places.place
order by places.position;
