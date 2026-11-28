import {createServer} from 'vite';
import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import fs from 'node:fs';
process.env.VITE_USE_FIREBASE_EMULATOR='true';process.env.VITE_FIREBASE_PROJECT_ID='demo-smart-tour';process.env.VITE_FIREBASE_API_KEY='demo-key-not-real';
const server=await createServer({mode:'development',server:{host:'127.0.0.1',port:4183,strictPort:true}});await server.listen();let browser;
const base='http://127.0.0.1:4183';
try{
 browser=await chromium.launch({channel:'chrome',headless:true});
 const ctx=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,permissions:['geolocation'],geolocation:{latitude:4.6,longitude:101.1,accuracy:8},acceptDownloads:true});
 const page=await ctx.newPage(),errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));page.on('request',r=>requests.push(r.url()));
 await page.route('https://tile.openstreetmap.org/**',r=>r.fulfill({status:200,contentType:'image/png',body:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVjUAAAAASUVORK5CYII=','base64')}));
 const nav=name=>page.getByRole('navigation',{name:'Driver navigation'}).getByRole('button',{name,exact:true});
 async function sign(email){await page.getByLabel('Email',{exact:true}).fill(email);await page.getByLabel('Password',{exact:true}).fill('Synthetic-pass-123');await page.getByRole('button',{name:'Sign in',exact:true}).click();await page.getByRole('heading',{name:'My map',exact:true}).waitFor({timeout:30000});}
 await page.goto(base+'/#/driver');await sign('collector-a@example.test');
 await page.getByRole('button',{name:'Save this location',exact:false}).click();const dialog=page.getByRole('dialog',{name:'Save place'});
 await dialog.waitFor();await dialog.getByLabel('Place name',{exact:true}).fill('Synthetic cafe');await dialog.getByLabel('Chinese name (optional)').fill('测试咖啡');
 await dialog.getByLabel('Save to list').selectOption('food');await dialog.getByLabel('Note (optional)').fill('PRIVATE PARKING NOTE');
 await dialog.getByLabel('Add photos (up to 5)').setInputFiles({name:'synthetic.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jVjUAAAAASUVORK5CYII=','base64')});
 await dialog.getByText('1 new photos',{exact:false}).waitFor();await dialog.getByRole('button',{name:'Save place',exact:true}).click();await dialog.waitFor({state:'hidden'});await page.getByText('Saved to Food & restaurants.',{exact:true}).waitFor();
 await page.getByRole('button',{name:'Clear selection'}).click();await page.getByRole('button',{name:'Save this location',exact:false}).click();await dialog.getByText('Possible duplicate within 100 m:',{exact:false}).waitFor();await dialog.getByRole('button',{name:'Close',exact:true}).click();
 await nav('Settings').click();await page.getByLabel('New list name').fill('Custom list');await page.getByRole('button',{name:'Add list',exact:true}).click();await page.locator('.collector-list').getByText('Custom list',{exact:true}).waitFor();
 await nav('Places').click();await page.getByRole('heading',{name:'Synthetic cafe'}).waitFor();await page.getByLabel('Search records').fill('unknown');await page.getByText('No saved places yet.',{exact:false}).waitFor();await page.getByLabel('Search records').fill('cafe');
 assert.ok(!requests.some(u=>u.includes('tile.openstreetmap.org')||u.includes('maps.googleapis.com')));
 await nav('Map').click();await page.getByRole('button',{name:'Show street map'}).click();await page.waitForFunction(()=>document.querySelector('.leaflet-tile-loaded'));assert.ok(requests.some(u=>u.includes('tile.openstreetmap.org')));await page.getByRole('button',{name:'Hide street map'}).click();
 await nav('Track').click();await page.getByRole('button',{name:'Start independent journey'}).click();await page.getByText('Foreground tracking',{exact:false}).waitFor();await page.getByLabel('Select saved place for visit',{exact:true}).selectOption({label:'Synthetic cafe'});await page.getByRole('button',{name:'Mark arrival'}).click();await page.getByRole('button',{name:'Mark departure'}).click();await page.getByRole('button',{name:'Finish journey'}).click();await page.getByRole('heading',{name:'Journey details'}).waitFor();
 await nav('Places').click();await page.locator('.collector-record').getByText('1 visits',{exact:false}).waitFor();
 await page.reload();await page.getByRole('heading',{name:'My map',exact:true}).waitFor();await nav('Places').click();await page.getByRole('heading',{name:'Synthetic cafe'}).waitFor();
 const d=page.waitForEvent('download');await page.getByRole('button',{name:'Photo: synthetic.png'}).click();const f=await d;assert.ok(fs.statSync(await f.path()).size>0);
 await nav('Track').click();await page.locator('.collector-history').first().click();await page.getByRole('button',{name:'Create itinerary draft'}).click();await page.getByRole('button',{name:'Load recorded journey'}).click();
 assert.equal(await page.locator('.workspace-stop-card').count(),1);assert.match(await page.locator('.workspace-stop-card').innerText(),/Synthetic cafe/);
 assert.ok(!(await page.locator('.workspace-stop-card').innerText()).includes('PRIVATE PARKING NOTE'));
 await page.getByTestId('btn-save-draft').click();await page.waitForFunction(()=>/saved to secure cloud/.test(document.querySelector('[data-testid=save-message]')?.innerText||''));
 await page.getByTestId('btn-publish-tour').click();await page.getByRole('button',{name:'Published Poster',exact:true}).waitFor({timeout:30000});
 const url=await page.evaluate(()=>{const records=JSON.parse(localStorage.getItem('mytguide_tours_store_v1')||'{}');return Object.values(records).find(t=>t.publicationStatus==='published'&&t.stops?.some(s=>s.title?.en==='Synthetic cafe'))?.passengerLink});
 assert.ok(url);const anon=await browser.newContext();const pp=await anon.newPage();await pp.goto(url);await pp.getByText('START LIVE TOUR',{exact:true}).waitFor();assert.ok(!(await pp.locator('body').innerText()).includes('PRIVATE PARKING NOTE'));await anon.close();
 await page.getByRole('button',{name:'Published Poster',exact:true}).click();await page.getByAltText('Published passenger tour QR').waitFor();await page.getByRole('button',{name:'Back to planner',exact:true}).click();

 await page.getByRole('button',{name:'My map & places'}).click();await page.getByRole('heading',{name:'My map',exact:true}).waitFor();
 const widths=await page.evaluate(()=>({scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth}));assert.ok(widths.scroll<=widths.client+2,JSON.stringify(widths));
 fs.mkdirSync('audit_screenshots',{recursive:true});await page.screenshot({path:'audit_screenshots/collector-map-mobile.png'});
 await nav('Settings').click();const backupDl=page.waitForEvent('download');await page.getByRole('button',{name:'Download full local backup'}).click();const backupFile=await backupDl;const bytes=fs.readFileSync(await backupFile.path());const pack=JSON.parse(bytes.toString('utf8'));assert.equal(pack.photos.length,1);assert.equal(pack.state.places.length,1);await page.getByLabel('Restore local backup').setInputFiles({name:'backup.json',mimeType:'application/json',buffer:bytes});await page.getByText('Import preview: 0 new places, 0 new journeys',{exact:false}).waitFor();await page.getByRole('button',{name:'Merge backup'}).click();await page.getByText('Restored 0 places and 0 journeys',{exact:false}).waitFor();await page.getByRole('button',{name:'Sign out',exact:true}).click();await sign('collector-b@example.test');await nav('Places').click();assert.equal(await page.getByRole('heading',{name:'Synthetic cafe'}).count(),0);await page.getByText('No saved places yet.',{exact:false}).waitFor();
 assert.deepEqual(errors,[]);console.log('PASS: mobile auth, GPS capture, photo, list, duplicate warning, local search, opt-in map tiles, independent journey, repeat-visit count, reload, photo download, itinerary handoff, account isolation and layout');
}finally{await browser?.close();await server.close();}
