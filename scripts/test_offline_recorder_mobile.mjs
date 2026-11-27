import http from 'node:http';
import {readFileSync,existsSync,statSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {build} from 'vite';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
process.env.VITE_USE_FIREBASE_EMULATOR='true';
process.env.VITE_FIREBASE_PROJECT_ID='demo-smart-tour';
process.env.VITE_FIREBASE_API_KEY='demo-key-not-real';
const DIST=mkdtempSync(join(tmpdir(),'smart-offline-'));
const BASE='http://127.0.0.1:4181';
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/json','.svg':'image/svg+xml','.png':'image/png'};
let browser,server;
try{
 await build({mode:'development',build:{outDir:DIST,emptyOutDir:true}});
 server=http.createServer((req,res)=>{
  if(req.url==='/api/synthetic-private'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end('{"synthetic":"PRIVATE-TEST"}');return;}
  let p=join(DIST,decodeURIComponent(req.url.split('?')[0]));
  if(!existsSync(p)||statSync(p).isDirectory())p=join(DIST,'index.html');
  res.writeHead(200,{'Content-Type':MIME[extname(p)]||'application/octet-stream'});res.end(readFileSync(p));
 });
 await new Promise(resolve=>server.listen(4181,'127.0.0.1',resolve));
 browser=await chromium.launch({channel:'chrome',headless:true});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
 const page=await context.newPage();
 await page.goto(BASE+'/#/operator');
 await page.getByTestId('driver-login-btn').click();
 await page.getByTestId('login-email-input').fill('offline-recorder@example.test');
 await page.getByTestId('login-password-input').fill('Synthetic-pass-123');
 await page.getByTestId('login-submit-btn').click();
 await page.getByTestId('driver-logout-btn').waitFor({timeout:30000});
 await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:30000});
 await page.locator('.select-template').selectOption('tpl-ipoh-driver-pilot');
 await page.getByRole('button',{name:'My Tour Recorder',exact:true}).click();
 await page.getByRole('button',{name:'Start recording tour',exact:true}).click();
 await page.getByRole('button',{name:'Mark arrival',exact:true}).click();
 await page.getByLabel('Private visit note').fill('Synthetic offline note');
 await page.getByRole('button',{name:'Save note',exact:true}).click();
 const cached=await page.evaluate(async()=>{
  await (await fetch('/api/synthetic-private')).json();
  const names=await caches.keys();
  const paths=[];
  for(const name of names){const c=await caches.open(name);for(const req of await c.keys())paths.push(new URL(req.url).pathname);}
  return {names,paths};
 });
 assert.ok(cached.names.some(n=>n.startsWith('mytguide-shell-')));
 assert.ok(cached.paths.includes('/index.html'));
 assert.ok(cached.paths.some(p=>p.includes('/assets/')&&p.endsWith('.js')));
 assert.ok(!cached.paths.some(p=>p.startsWith('/api/')));
 console.log('PASS: built application shell precached; arbitrary API response excluded');
 await context.setOffline(true);
 await page.reload({waitUntil:'domcontentloaded'});
 await page.getByTestId('driver-logout-btn').waitFor({timeout:30000});
 await page.getByRole('button',{name:'My Tour Recorder',exact:true}).click();
 await page.getByRole('button',{name:'Mark departure',exact:true}).waitFor();
 await page.locator('.recorder-log').getByText('Synthetic offline note',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Mark departure',exact:true}).click();
 await page.getByRole('heading',{name:'Tasik Cermin 1, Ipoh',exact:true}).waitFor();
 await context.setOffline(false);
 await page.reload();
 await page.getByTestId('driver-logout-btn').waitFor();
 await page.getByRole('button',{name:'My Tour Recorder',exact:true}).click();
 await page.getByRole('heading',{name:'Tasik Cermin 1, Ipoh',exact:true}).waitFor();
 await page.locator('.recorder-log').getByText('Synthetic offline note',{exact:true}).waitFor();
 console.log('PASS: offline reload, authenticated local recorder resume, offline departure and subsequent reconnect retained data');
}finally{await browser?.close();if(server)await new Promise(r=>server.close(r));rmSync(DIST,{recursive:true,force:true});}
