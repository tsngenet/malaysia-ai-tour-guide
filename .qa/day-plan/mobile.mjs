import assert from 'node:assert/strict';
import {preview} from 'vite';
import {chromium} from 'playwright';
import {createRequire} from 'node:module';
import {onRequestGet} from '../../functions/api/weather.js';
import {malaysiaDay} from '../../src/lib/stopWeather.js';

const binary=createRequire(import.meta.url)('./browser/node_modules/@sparticuz/chromium');
const url = 'https://maig.example/api/weather?area=Ipoh';
const result = await onRequestGet({request:new Request(url)}, Date.now(), async (endpoint, options)=>{
  let response=await fetch(endpoint,{...options,redirect:'manual',signal:AbortSignal.timeout(11000)}).catch(err=>{
    console.log('MET source error',err.name, err.cause?.code || err.cause?.message?.slice(0,130) || 'unknown');throw err;
  });
  console.log('MET source status',response.status);
  if(response.status>=300 && response.status<400){
    const next=new URL(response.headers.get('location'),endpoint);
    console.log('MET redirect',next.origin,next.pathname);
    if(next.origin==='https://api.data.gov.my' && /^\/weather\/forecast\/?$/.test(next.pathname)) {
      response=await fetch(next,{...options,signal:AbortSignal.timeout(7000)});
      console.log('MET redirected status',response.status);
    }
  }
  if (response.ok) {
    const rows = await response.clone().json();
    console.log('MET rows', rows.length, rows[0]?.date, rows.filter(r=>/Ipoh|Kinta|Kuala Lumpur|Putrajaya|Melaka/i.test(r.location?.location_name)).map(r=>r.location.location_name).join(', '));
  }
  return response;
});
console.log('Ipoh forecast check',result.status);
const browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args});
const server=await preview({configFile:false,preview:{host:'127.0.0.1',port:4132,strictPort:true}});
try {
  const errors=[];
  const page=await browser.newPage({isMobile:true,hasTouch:true,viewport:{width:360,height:780}});
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(5000);
  await page.route('**/*',request=>{
    const dest = new URL(request.request().url());
    if(dest.origin!=='http://127.0.0.1:4132') return request.abort();
    if(dest.pathname==='/api/weather'){
      assert.equal(dest.search,'?area=Ipoh');
      return request.fulfill({json:{day:malaysiaDay(Date.now()),area:'Ipoh',name:'Ipoh',range:[23,32],periods:['Tiada hujan','Ribut petir','Hujan']}});
    }
    return request.continue();
  });
  await page.goto('http://127.0.0.1:4132/');
  const click=name=>page.getByRole('button',{name}).tap();
  const expectTitle=async name=>assert.match(await page.locator('h2').innerText(),name);
  const checkWidth=async()=>assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
  await page.getByText('Thunderstorms possible').waitFor();
  await checkWidth();
  await click(/Move Kek Lok Tong.*earlier/);
  await click(/Shorten Kek Lok Tong/);
  await expectTitle(/Concubine/);
  await click('Share changes');
  await expectTitle(/Kek Lok Tong/);
  await page.getByText('Planned stay · 40 min').waitFor();
  await click('Next stop');
  await expectTitle(/Concubine/);
  assert.equal(await page.getByRole('button',{name:/Move Concubine.*earlier/}).isDisabled(),true);
  await click(/Extend Concubine/);
  await click('Undo edits');
  await page.getByText('Planned stay · 35 min').waitFor();
  await page.getByLabel('Passenger language').selectOption('ms');
  await page.getByText('Ribut petir').waitFor();
  await page.setViewportSize({width:320,height:640});
  await checkWidth();
  await page.context().setOffline(true);
  await page.getByText(/Ramalan tidak tersedia/).waitFor();
  await click('Reset sample trip');
  await expectTitle(/Concubine/);
  assert.deepEqual(errors,[]);
  console.log('PASS mobile preview: 360/320, edit, share, next, lock, undo, Malay, offline, reset. Weather fixture used for browser assertions.');
} finally {
  await browser.close();
  await server.close();
}
