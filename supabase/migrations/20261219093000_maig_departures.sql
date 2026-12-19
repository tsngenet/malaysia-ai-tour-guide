-- MAIG only. Driver sign-in is verified by Supabase. Guests receive a separate
-- random capability per device. Never put a membership secret in the QR or URL.
create table public.maig_trips (
  id uuid primary key default gen_random_uuid(),
  driver uuid not null references auth.users(id) on delete cascade,
  invite uuid unique default gen_random_uuid(),
  route jsonb not null check (jsonb_typeof(route->'stops')='array' and jsonb_array_length(route->'stops') between 1 and 100 and octet_length(route::text)<=500000),
  agency text, agency_name text, form text,
  expires timestamptz not null default now()+interval '24 hours', ended timestamptz
);
create unique index one_active_departure on public.maig_trips(driver) where ended is null;
create table public.maig_members (
  trip uuid not null references public.maig_trips on delete cascade,
  member uuid not null default gen_random_uuid(), secret uuid not null default gen_random_uuid(),
  response jsonb, submitted timestamptz, primary key(trip,member), unique(trip,secret)
);
-- Only recordings explicitly attached to this departure are accessible.
create table public.maig_clips (
  trip uuid not null references public.maig_trips on delete cascade,
  filename text not null check(filename ~ '^[A-Za-z0-9_-]{1,96}\.(mp3|wav|webm|ogg|m4a)$'),
  audio text not null check(length(audio) between 4 and 4194304 and audio ~ '^[A-Za-z0-9+/]+=*$'),
  primary key(trip,filename)
);
alter table public.maig_trips enable row level security;
alter table public.maig_members enable row level security;
alter table public.maig_clips enable row level security;
revoke all on public.maig_trips,public.maig_members,public.maig_clips from public,anon,authenticated;

create function public.maig_driver(action text, sid uuid default null, payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.maig_trips; u uuid:=auth.uid(); meta jsonb:=auth.jwt()->'app_metadata';
begin
  if u is null or (auth.jwt()->>'is_anonymous')::boolean is distinct from false then raise exception 'Sign in as a driver'; end if;
  perform pg_advisory_xact_lock(hashtextextended(u::text,0));
  update public.maig_trips set ended=expires, invite=null where driver=u and ended is null and expires<=now();
  select * into d from public.maig_trips where driver=u and ended is null for update;
  if action='start' then
    if d.id is not null then raise exception 'A trip is already active'; end if;
    if jsonb_typeof(payload#>'{route,stops}') is distinct from 'array' or
      (coalesce(payload->>'form','')<>'' and (payload->>'form' !~ '^https://[^/[:space:]]+' or length(payload->>'form')>2048))
      then raise exception 'Check route or form'; end if;
    insert into public.maig_trips(driver,route,agency,agency_name,form)
    values(u,payload->'route',meta->>'agencyId',meta->>'agencyName',payload->>'form') returning * into d;
    if (select count(*) from jsonb_object_keys(payload->'clips')) > 100 or octet_length((payload->'clips')::text)>12582912 then raise exception 'Too many clips'; end if;
    insert into public.maig_clips(trip,filename,audio) select d.id,key,value from jsonb_each_text(payload->'clips');
  elsif action='active' then
    if d.id is null then return null; end if;
  elsif d.id is null or d.id is distinct from sid then raise exception 'Trip unavailable';
  elsif action='end' then
    update public.maig_trips set ended=now(),invite=null where id=sid;
    delete from public.maig_clips where trip=sid;
    return jsonb_build_object('ended',true);
  elsif action<>'verify' or action is null then raise exception 'Invalid action';
  end if;
  return jsonb_build_object('sessionId',d.id,'invite',d.invite,'route',d.route,'expires',d.expires);
end $$;

create function public.maig_join(invitation uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.maig_trips; m public.maig_members;
begin
  select * into d from public.maig_trips where invite=invitation and ended is null and expires>now() for update;
  if not found or (select count(*) from public.maig_members where trip=d.id)>=100 then raise exception 'Invitation unavailable or expired'; end if;
  insert into public.maig_members(trip) values(d.id) returning * into m;
  return jsonb_build_object('sid',m.trip,'uid',m.member,'secret',m.secret);
end $$;

create function public.maig_member(sid uuid, credential uuid, action text default 'read', payload jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare d public.maig_trips; m public.maig_members; finished timestamptz;
begin
  select * into m from public.maig_members where trip=sid and secret=credential;
  if not found then raise exception 'Trip unavailable'; end if;
  select * into d from public.maig_trips where id=sid;
  finished:=coalesce(d.ended,case when d.expires<=now() then d.expires end);
  if finished is not null then
    if now()>=finished+interval '7 days' then raise exception 'Feedback window closed'; end if;
    if action='feedback' then
      if payload is null or not (payload ? 'stars') or coalesce(payload->>'stars','') !~ '^[1-5]$' or
        octet_length(payload::text)>64000 or length(payload->>'comment')>2000 or
        (payload ? 'journeyStars' and coalesce(payload->>'journeyStars','') !~ '^[1-5]$') or
        (payload ? 'attractionFeedback' and jsonb_typeof(payload->'attractionFeedback')<>'array')
        then raise exception 'Invalid feedback'; end if;
      update public.maig_members set response=payload,submitted=now() where trip=sid and secret=credential and submitted is null returning * into m;
      if not found then raise exception 'Already submitted'; end if;
    elsif action<>'read' then raise exception 'Trip ended'; end if;
    return jsonb_build_object('status','ended','ended',finished,'agencyId',d.agency,'agency',coalesce(d.agency_name,d.agency,'MAIG'),'form',d.form,'response',m.response);
  end if;
  if action='clip' then
    return (select to_jsonb(audio) from public.maig_clips where trip=sid and filename=payload->>'filename');
  end if;
  if action<>'read' then raise exception 'Invalid action'; end if;
  return jsonb_build_object('status','active','route',d.route,'expires',d.expires);
end $$;

create function public.maig_feedback(page_offset int default 0) returns setof jsonb language sql stable security definer set search_path='' as $$
  select m.response||jsonb_build_object('id',m.member,'sessionId',d.id,'driver',d.driver,'submitted',m.submitted)
  from public.maig_members m join public.maig_trips d on d.id=m.trip
  where m.submitted is not null and d.agency<>'' and d.agency=auth.jwt()#>>'{app_metadata,agencyId}'
  and (auth.jwt()#>'{app_metadata,agencyReviewer}')='true'::jsonb
  order by m.submitted desc,m.member limit 25 offset greatest(0,page_offset)
$$;
revoke all on function public.maig_driver(text,uuid,jsonb),public.maig_feedback(int),public.maig_join(uuid),public.maig_member(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.maig_driver(text,uuid,jsonb),public.maig_feedback(int) to authenticated;
grant execute on function public.maig_join(uuid),public.maig_member(uuid,uuid,text,jsonb) to anon,authenticated;
