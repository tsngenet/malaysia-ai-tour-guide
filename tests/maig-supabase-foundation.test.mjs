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
