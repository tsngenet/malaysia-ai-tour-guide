import test from 'node:test';
import assert from 'node:assert/strict';
import {initialPlan, revisePlan, orderedStops, moveVisit, visitMinutes} from '../src/lib/dayPlan.js';
import {calculateSchedule} from '../src/lib/scheduleEngine.js';
import {LiveSessionCore} from '../workers/live-session/session-core.mjs';
import {forecastArea,forecastFor,malaysiaDay,describeWeather} from '../src/lib/stopWeather.js';
import {onRequestGet} from '../functions/api/weather.js';

const stops = [{id:'hall',title:'Hall'},{id:'lane',title:'Lane'},{id:'museum',title:'Museum'}];
const p=initialPlan([20,40,60],1);
const rain = {...p,order:[0,2,1],minutes:[20,30,70]};
test('sheltered stop moves forward and duration follows the place',()=>{
  const result=orderedStops(stops,revisePlan(p,rain));
  assert.deepEqual(result.map(s=>[s.id,s.durationMinutes]),[['hall',20],['museum',70],['lane',30]]);
  assert.equal(stops[1].id,'lane');
  assert.deepEqual(p.order,[0,1,2]);
});
test('changes are bounded and cannot skip or edit completed visits',()=>{
  for(const invalid of [{order:[0,1,1]},{order:[0,1]},{order:[0,1,4]},{order:[1,0,2]},
    {minutes:[10,40,60]},{minutes:[20,0,60]},{minutes:[20,361,40]},{minutes:[20,12.5,15]},
    {index:0},{index:3},{revision:2}]) assert.throws(()=>revisePlan(p,{...p,...invalid}));
  assert.deepEqual([visitMinutes(-1),visitMinutes(450),visitMinutes(30)],[5,360,30]);
});
test('changed driving legs lose old overrides, the remaining schedule recalculates',()=>{
  const input=stops.map((s,i)=>({stopId:s.id,manualTravelMinutes:i?20:0,durationMinutes:30}));
  const result=moveVisit(input,2,1);
  assert.deepEqual(result.map(s=>s.manualTravelMinutes),[0,undefined,undefined]);
  const before=calculateSchedule({stops:result,startTime:'09:00'});
  const after=calculateSchedule({stops:result.map((s,i)=>i===1?{...s,durationMinutes:15}:s),startTime:'09:00'});
  assert.equal(before.scheduledStops[2].arrivalMinutes-after.scheduledStops[2].arrivalMinutes,15);
  assert.equal(after.scheduledStops[2].isTimingTentative,true);
});
function join(core,role) {
  const messages=[];
  const conn=core.connect({role,token:role==='driver'?'d':'p',socket:{send:x=>messages.push(JSON.parse(x)),close(){}}});
  return {messages,send:(plan,id)=>core.handleMessage(conn,JSON.stringify({v:1,id,type:'plan',plan}))};
}
test('one authorized change reaches two passengers, rejects stale edits, survives reconnect',()=>{
  const core=new LiveSessionCore();
  core.create({sessionId:'s',driverId:'user',driverToken:'d',inviteToken:'p',visitMinutes:p.minutes,currentIndex:1});
  const driver=join(core,'driver'),a=join(core,'passenger'),b=join(core,'passenger');
  a.send(rain,'attempt');
  assert.equal(a.messages.at(-1).code,'driver-only');
  driver.send({...rain,notes:'private'},'one');
  for(const client of [a,b]) {
    assert.deepEqual(client.messages.at(-1).state.plan,revisePlan(p,rain));
    assert.ok(!JSON.stringify(client.messages).includes('private'));
  }
  driver.send(rain,'two');
  assert.equal(driver.messages.at(-1).code,'stale-plan');
  const restored=new LiveSessionCore();
  restored.restore(core.snapshotForStorage());
  assert.equal(join(restored,'passenger').messages[0].state.plan.revision,1);
  const next=join(restored,'driver');
  next.send({...restored.plan,index:2},'three');
  assert.equal(restored.currentIndex,2);
  restored.endByDriverToken('d');
  assert.equal(restored.getState().plan,null);
});
const time=Date.parse('2026-12-18T16:05:00Z'),day='2026-12-19';
const row={location:{location_name:'Ipoh'},date:day,morning_forecast:'Tiada hujan',
 afternoon_forecast:'Ribut petir di satu dua tempat',night_forecast:'Hujan',min_temp:24,max_temp:32};
test('Malaysia date, regional matches, rain and no-rain do not conflict',()=>{
  assert.equal(malaysiaDay(time),day);
  assert.equal(forecastArea({lat:4.6,lng:101.08}),'Ipoh');
  assert.equal(forecastArea({lat:2.94,lng:101.69}),'Putrajaya');
  assert.equal(forecastArea(null,'Unlisted'),null);
  assert.equal(forecastFor([row],'Melaka',day),null);
  assert.equal(forecastFor([row],'Ipoh','2026-12-18'),null);
  assert.deepEqual(forecastFor([row],'Ipoh',day).periods.map(s=>describeWeather(s,'en')),
    ['No rain expected','Thunderstorms possible','Rain possible']);
  assert.equal(describeWeather(row.afternoon_forecast,'ms'),row.afternoon_forecast);
});
test('forecast only requests the day, no location history, invite or passenger GPS',async()=>{
  const request=new Request('https://example.test/api/weather?area=Ipoh&invite=secret&lat=4.6001');
  const res=await onRequestGet({request},time,async url=>{
    assert.equal(url,'https://api.data.gov.my/weather/forecast/?filter=2026-12-19@date&limit=1000');
    return Response.json([row]);
  });
  assert.equal(res.status,200);
  assert.deepEqual((await res.json()).range,[24,32]);
});
test('weather failure never substitutes another area or yesterday',async()=>{
  const request=new Request('https://example.test/api/weather?area=Melaka');
  const missing=await onRequestGet({request},time,async()=>Response.json([row]));
  assert.equal(missing.status,404);
  const error=await onRequestGet({request},time,async()=>{throw Error('offline')});
  assert.equal(error.status,503);
  assert.equal(error.headers.get('cache-control'),'no-store');
  const invalid=await onRequestGet({request:new Request('https://example.test/api/weather?area=constructor')},time);
  assert.equal(invalid.status,400);
});
