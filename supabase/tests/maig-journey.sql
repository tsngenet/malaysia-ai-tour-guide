-- MAIG staging only. Run the entire file as a single script in the SQL editor.
-- Uses simulated role claims. Browser sign-in and live GPS need separate tests.
-- All synthetic writes are rolled back on success or failure.
do $test$
declare drv uuid:=gen_random_uuid(); t jsonb; p jsonb; p2 jsonb; trip_id uuid; inv uuid; sk uuid; plan jsonb:='{"stops":[{"name":"Batu Caves"},{"name":"National Mosque"},{"name":"KL Tower"}]}';
begin
  begin
    insert into auth.users(id) values(drv);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',drv,'role','authenticated','is_anonymous',false)::text,true);
    set local role authenticated;
    insert into public.maig_tour_drafts(tour_id,driver_uid,payload) values(drv::text,drv,plan);
    insert into public.maig_tour_published(tour_id,driver_uid,code,payload) values(drv::text,drv,upper(left(drv::text,12)),plan);
    t:=public.maig_driver('start',null,jsonb_build_object('route',plan,'clips','{}'::jsonb));
    trip_id:=(t->>'sessionId')::uuid; inv:=(t->>'invite')::uuid;
    if trip_id is null or inv is null then raise exception 'trip identifiers missing'; end if;
    reset role;
    perform set_config('request.jwt.claims','{"role":"anon"}',true);
    set local role anon;
    if (select payload from public.maig_tour_published where code=upper(left(drv::text,12))) is distinct from plan then raise exception 'snapshot mismatch'; end if;
    p:=public.maig_join(inv); p2:=public.maig_join(inv); sk:=(p->>'secret')::uuid;
    if p->>'uid' is not distinct from p2->>'uid' or p->>'secret' is not distinct from p2->>'secret' then raise exception 'device overlap'; end if;
    if public.maig_member(trip_id,sk)->'route' is distinct from plan then raise exception 'unexpected itinerary'; end if;
    reset role;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',drv,'role','authenticated','is_anonymous',false)::text,true);
    set local role authenticated;
    perform public.maig_driver('end',trip_id);
    reset role;
    perform set_config('request.jwt.claims','{"role":"anon"}',true);
    set local role anon;
    if public.maig_member(trip_id,sk)->>'status' is distinct from 'ended' then raise exception 'trip still active'; end if;
    perform public.maig_member(trip_id,sk,'feedback','{"stars":5}');
    if public.maig_member(trip_id,(p2->>'secret')::uuid)->'response' is distinct from 'null'::jsonb then raise exception 'feedback crossover'; end if;
    if public.maig_member(trip_id,sk)#>>'{response,stars}' is distinct from '5' then raise exception 'feedback missing'; end if;
    reset role;
    raise exception sqlstate 'Z0091' using message='discard test rows';
  exception when sqlstate 'Z0091' then null;
  end;
  if exists(select 1 from auth.users where id=drv)
    or exists(select 1 from public.maig_tour_drafts where driver_uid=drv)
    or exists(select 1 from public.maig_tour_published where driver_uid=drv)
    or exists(select 1 from public.maig_trips where id=trip_id)
    or exists(select 1 from public.maig_members as m where m.trip=trip_id)
  then raise exception 'cleanup failed'; end if;
end $test$;
select 'PASS' as maig_database_journey;
