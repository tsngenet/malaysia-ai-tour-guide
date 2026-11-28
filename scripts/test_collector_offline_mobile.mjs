import http from 'node:http';
import {readFileSync,existsSync,statSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,extname} from 'node:path';
import {build} from 'vite';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
process.env.VITE_USE_FIREBASE_EMULATOR='true';process.env.VITE_FIREBASE_PROJECT_ID='demo-smart-tour';process.env.VITE_FIREBASE_API_KEY='demo-key-not-real';
const DIST=mkdtempSync(join(tmpdir(),'collector-offline-')),BASE='http://127.0.0.1:4184';
const MIME={'.html':'text/html','.js':'text/javascript','.css':'text/css','.json':'application/json','.webmanifest':'application/json','.svg':'image/svg+xml','.png':'image/png'};
let browser,server;
try{
 await build({mode:'development',build:{outDir:DIST,emptyOutDir:true}});
 server=http.createServer((req,res)=>{let p=join(DIST,decodeURIComponent(req.url.split('?')[0]));if(!existsSync(p)||statSync(p).isDirectory())p=join(DIST,'index.html');res.writeHead(200,{'Content-Type':MIME[extname(p)]||'application/octet-stream'});res.end(readFileSync(p));});
 await new Promise(r=>server.listen(4184,'127.0.0.1',r));
 browser=await chromium.launch({channel:'chrome',headless:true});const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});
 const page=await ctx.newPage();
 async function sign(p){await p.getByLabel('Email',{exact:true}).fill('collector-offline@example.test');await p.getByLabel('Password',{exact:true}).fill('Synthetic-pass-123');await p.getByRole('button',{name:'Sign in',exact:true}).click();await p.getByRole('heading',{name:'My map',exact:true}).waitFor({timeout:30000});}
 const nav=(p,n)=>p.getByRole('navigation',{name:'Driver navigation'}).getByRole('button',{name:n,exact:true});
 await page.goto(BASE+'/#/driver');await sign(page);await page.waitForFunction(()=>!!navigator.serviceWorker.controller,null,{timeout:30000});
 await ctx.setOffline(true);await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('heading',{name:'My map',exact:true}).waitFor({timeout:30000});
 await page.getByRole('button',{name:'Enter coordinates manually'}).click();let dlg=page.getByRole('dialog',{name:'Save place'});await dlg.getByLabel('Latitude').fill('4.6');await dlg.getByLabel('Longitude').fill('101.1');await dlg.getByLabel('Place name',{exact:true}).fill('Offline sample');await dlg.getByLabel('Add photos (up to 5)').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVjUAAAAASUVORK5CYII=','base64')});await dlg.getByText('1 new photos',{exact:false}).waitFor();await dlg.getByRole('button',{name:'Save place',exact:true}).click();await dlg.waitFor({state:'hidden'});
 await page.reload({waitUntil:'domcontentloaded'});await nav(page,'Places').click();await page.getByRole('heading',{name:'Offline sample',exact:true}).waitFor();
 await nav(page,'Settings').click();const down=page.waitForEvent('download');await page.getByRole('button',{name:'Download full local backup'}).click();const file=await down;const bytes=readFileSync(await file.path());assert.equal(JSON.parse(bytes.toString('utf8')).photos.length,1);
 await ctx.setOffline(false);const fresh=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,acceptDownloads:true});const p2=await fresh.newPage();await p2.goto(BASE+'/#/driver');await sign(p2);
 await nav(p2,'Places').click();await p2.getByText('No saved places yet.',{exact:false}).waitFor();
 await nav(p2,'Settings').click();await p2.getByLabel('Restore local backup').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:bytes});await p2.getByText('Import preview: 1 new places',{exact:false}).waitFor();await p2.getByRole('button',{name:'Merge backup'}).click();await p2.getByText('Restored 1 places',{exact:false}).waitFor();
 await nav(p2,'Places').click();await p2.getByRole('heading',{name:'Offline sample',exact:true}).waitFor();const pd=p2.waitForEvent('download');await p2.getByRole('button',{name:'Photo: synthetic.png'}).click();assert.ok(readFileSync(await (await pd).path()).length>0);
 await p2.reload();await nav(p2,'Places').click();await p2.getByRole('heading',{name:'Offline sample',exact:true}).waitFor();
 console.log('PASS: built PWA offline reopen, offline coordinate/photo capture, offline export, same-account restore into clean browser, original photo recovered and persisted');
}finally{await browser?.close();if(server)await new Promise(r=>server.close(r));rmSync(DIST,{recursive:true,force:true});}
