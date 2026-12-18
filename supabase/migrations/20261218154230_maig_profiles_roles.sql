-- MAIG-only baseline. Never apply to DriverCore.
create table public.maig_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default '' check (length(display_name) <= 120),
  updated_at timestamptz not null default now()
);
alter table public.maig_profiles enable row level security;
revoke all on public.maig_profiles from anon, authenticated;
grant select, insert, update on public.maig_profiles to authenticated;
create policy maig_profile_select on public.maig_profiles for select to authenticated
  using (user_id = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
create policy maig_profile_insert on public.maig_profiles for insert to authenticated
  with check (user_id = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
create policy maig_profile_update on public.maig_profiles for update to authenticated
  using (user_id = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false)
  with check (user_id = (select auth.uid()) and (select (auth.jwt()->>'is_anonymous')::boolean) is false);
-- Staff roles and agency claims are administrator-managed app_metadata only.
-- No client-writable role/agency columns.
