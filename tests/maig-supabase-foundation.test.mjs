import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdirSync, readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { driverSession,createMaigAuthItineraryService } from '../src/lib/supabase.js';

test('MAIG foundation SQL applies; draft/profile ownership and anonymous write denial', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key);
      create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
      create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb) $$;
      grant usage on schema auth to anon,authenticated;
      insert into auth.users values ('00000000-0000-0000-0000-000000000001'),('00000000-0000-0000-0000-000000000002');`);
    for (const file of readdirSync(new URL('../supabase/migrations/', import.meta.url)).sort()) {
      await db.exec(readFileSync(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
    }
    const a='00000000-0000-0000-0000-000000000001', b='00000000-0000-0000-0000-000000000002';
    const become=async(id,anonymous=false)=>{
      await db.exec('reset role');
      await db.query("select set_config('request.jwt.claim.sub',$1,false),set_config('request.jwt.claims',$2,false)",[id,JSON.stringify({is_anonymous:anonymous})]);
      await db.exec('set role authenticated');
    };
    await become(a);
    await db.query("insert into maig_profiles(user_id,display_name) values($1,'Driver A')",[a]);
    await db.query("insert into maig_tour_drafts(tour_id,driver_uid,payload) values('draft-a',$1,'{}')",[a]);
    await db.query("insert into maig_tour_published(tour_id,driver_uid,code,payload) values('tour-a',$1,'TOUR-A','{\"stops\":[{}]}')",[a]);
    assert.equal((await db.query("update maig_tour_published set code='TOUR-A2' where tour_id='tour-a' returning tour_id")).rows.length,1);
    assert.equal((await db.query("select tour_id from maig_tour_drafts")).rows.length,1);
    await assert.rejects(db.query("insert into maig_tour_drafts(tour_id,driver_uid,payload) values('forged',$1,'{}')",[b]));
    await become(b);
    assert.equal((await db.query("select tour_id from maig_tour_drafts")).rows.length,0);
    assert.equal((await db.query("select user_id from maig_profiles")).rows.length,0);
    assert.equal((await db.query("update maig_tour_published set code='FORGED' where tour_id='tour-a' returning tour_id")).rows.length,0);
    await become(a,true);
    assert.equal((await db.query("select tour_id from maig_tour_drafts")).rows.length,0);
    await assert.rejects(db.query("insert into maig_tour_published(tour_id,driver_uid,code,payload) values('anonymous',$1,'NOPE','{\"stops\":[{}]}')",[a]));
    await db.exec('reset role; set role anon');
    assert.equal((await db.query("select tour_id,code,payload from maig_tour_published")).rows.length,1);
    await assert.rejects(db.query("select driver_uid from maig_tour_published"));
    await assert.rejects(db.query("select * from maig_tour_drafts"));
    for (const table of ['maig_trips','maig_clips','maig_members']) {
      await assert.rejects(db.query('select * from '+table));
    }
    const scalar=async(sql,params=[])=>(await db.query('select '+sql+' as result',params)).rows[0].result;
    await become(a);
    const start=()=>scalar("maig_driver('start',null,$1)",[JSON.stringify({
      route:{stops:[{title:'First',durationMinutes:35},{title:'Second',durationMinutes:30}]},
      clips:{'take.wav':'VEVTVA=='}
    })]);
    const {sessionId:sid,invite}=await start();
    await assert.rejects(start());
    await become(b);
    await assert.rejects(scalar("maig_driver('end',$1)",[sid]));
    await assert.rejects(scalar("maig_driver('verify',$1)",[sid]));
    assert.equal(await scalar("maig_driver('active')"),null);
    await db.exec('reset role; set role anon');
    await assert.rejects(scalar("maig_driver('start')"));
    await assert.rejects(scalar("maig_join(gen_random_uuid())"));
    const join=()=>scalar('maig_join($1)',[invite]);
    const one=await join(),two=await join();
    assert.notEqual(one.secret,two.secret);
    const read=(secret,action='read',payload={})=>scalar('maig_member($1,$2,$3,$4)',[sid,secret,action,JSON.stringify(payload)]);
    await assert.rejects(read(invite));
    assert.equal((await read(one.secret)).route.stops.length,2);
    assert.equal(await read(two.secret,'clip',{filename:'take.wav'}),'VEVTVA==');
    await assert.rejects(read(one.secret,'feedback',{stars:5}));
    await become(a);
    await scalar("maig_driver('end',$1)",[sid]);
    await db.exec('reset role; set role anon');
    await assert.rejects(join());
    await assert.rejects(read(one.secret,'clip',{filename:'take.wav'}));
    assert.equal((await read(one.secret)).route,undefined);
    await assert.rejects(read(one.secret,'feedback',{stars:8}));
    assert.equal((await read(one.secret,'feedback',{stars:4,comment:'Original'})).response.comment,'Original');
    await assert.rejects(read(one.secret,'feedback',{stars:5}));
    assert.equal((await read(two.secret)).response,null);
    await become(b);
    assert.equal((await db.query('select * from maig_feedback()')).rows.length,0);
    await become(a);
    const another=await start();
    await db.exec("reset role; update maig_trips set expires=now()-interval '1 day' where ended is null; set role anon");
    await assert.rejects(scalar('maig_join($1)',[another.invite]));
  } finally { await db.close(); }
});

test('driver session refuses anonymous users and cannot promote user metadata',()=>{
  assert.equal(driverSession({id:'x',email:'a@example.test',is_anonymous:true}),null);
  assert.equal(driverSession({id:'x',email:'a@example.test',user_metadata:{role:'admin'}}).role,'user');
});

test('registration pending email confirmation does not fabricate an authenticated session',async()=>{
  const service=createMaigAuthItineraryService({auth:{signUp:async()=>({data:{user:{id:'x'},session:null},error:null})}});
  assert.deepEqual(await service.registerDriver('qa@example.test','pass12345'),{pendingEmailConfirmation:true});
});
