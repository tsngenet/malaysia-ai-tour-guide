-- Published snapshots never expose private driver draft notes or owner IDs.
create table public.maig_tour_drafts (
  tour_id text not null check (length(tour_id) between 1 and 160),
  driver_uid uuid not null references auth.users(id) on delete cascade,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 500000),
  updated_at timestamptz not null default now(),
  primary key (driver_uid, tour_id)
);
alter table public.maig_tour_drafts enable row level security;
revoke all on public.maig_tour_drafts from anon, authenticated;
grant select, insert, update, delete on public.maig_tour_drafts to authenticated;
create policy maig_draft_owner on public.maig_tour_drafts for all to authenticated
using (driver_uid = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false)
with check (driver_uid = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false);

create table public.maig_tour_published (
  tour_id text primary key check (length(tour_id) between 1 and 160),
  driver_uid uuid not null references auth.users(id) on delete cascade,
  code text not null unique check (code ~ '^[A-Z0-9-]{3,32}$'),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 500000
    and jsonb_typeof(payload->'stops') = 'array' and jsonb_array_length(payload->'stops') between 1 and 100
    and not (payload ?| array['driverUid','driver_uid','notes','agencyId','privateNotes'])),
  published_at timestamptz not null default now()
);
alter table public.maig_tour_published enable row level security;
revoke all on public.maig_tour_published from anon, authenticated;
grant select (tour_id, code, payload, published_at) on public.maig_tour_published to anon, authenticated;
grant insert on public.maig_tour_published to authenticated;
grant update (code,payload,published_at) on public.maig_tour_published to authenticated;
create policy maig_published_read on public.maig_tour_published for select to anon,authenticated using (true);
create policy maig_published_insert on public.maig_tour_published for insert to authenticated
with check (driver_uid = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
create policy maig_published_update on public.maig_tour_published for update to authenticated
using (driver_uid = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false)
with check (driver_uid = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
