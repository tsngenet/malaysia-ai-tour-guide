/**
 * Live staging acceptance checkpoint. The case registry intentionally includes
 * every required check; unimplemented checks BLOCK, never PASS or skip.
 * Only public-shell checks run here until the isolated backend is provisioned.
 * No login, fixture writes, paid voice or paid AI calls are made by this phase.
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { cases } from './lib/acceptance-cases.mjs';
import { writeAcceptanceReport } from './lib/acceptance-report.mjs';

const url = new URL(process.env.MAIG_STAGING_URL || 'https://maig-staging.pages.dev');
const allowed = url.hostname === 'maig-staging.pages.dev' || /^[a-z0-9-]+\.maig-staging\.pages\.dev$/.test(url.hostname);
assert.ok(allowed && url.protocol === 'https:' && !url.username && !url.password && !url.port && url.pathname === '/' && !url.search && !url.hash,'Only an isolated MAIG Pages staging origin is permitted');
const base = url.origin;
const dir = 'qa-records/cloudflare-staging/' + new Date().toISOString().replace(/[:.]/g,'-')+'-'+randomUUID().slice(0,8);
const outcomes = new Map();
async function check(id, fn) {
  try { await fn(); outcomes.set(id,{status:'PASS',detail:'Live staging assertion passed'}); }
  catch (e) { outcomes.set(id,{status:'FAIL',detail:String(e.name || 'Error') + ': ' + String(e.message || '').split('\n')[0].replace(/https:\/\/[^\s]+/g,'[url]').slice(0,200)}); }
}
const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || ['/usr/bin/chromium','/usr/bin/google-chrome'].find(existsSync);
let browser, context, page;
try {
  await check('G1', async () => {
    const response = await fetch(base+'/manifest.webmanifest', {redirect:'error',signal:AbortSignal.timeout(20000)});
    assert.equal(response.status,200);
    const m = await response.json();
    assert.equal(m.display,'standalone');
    assert.ok(m.name && m.icons?.length,'Manifest lacks name or icons');
  });
  browser = await chromium.launch({executablePath,proxy:process.env.MAIG_QA_PROXY?{server:process.env.MAIG_QA_PROXY}:undefined,
    args:['--no-sandbox',...(process.env.MAIG_QA_CA_SPKI?['--ignore-certificate-errors-spki-list='+process.env.MAIG_QA_CA_SPKI]:[])]});
  context = await browser.newContext({viewport:{width:360,height:800},isMobile:true,hasTouch:true});
  // This phase must not ever generate billable content. Only same-origin
  // synthetic reads and static assets are allowed; browser requests to provider
  // domains or chat/speech endpoints are aborted visibly.
  await context.route('**/*', async route => {
    const request = route.request(), target = new URL(request.url());
    if (request.method() !== 'GET' || target.pathname.startsWith('/api/') || /elevenlabs/i.test(target.hostname)) return route.abort();
    return route.continue();
  });
  page = await context.newPage();
  async function landing() {
    await page.goto(base,{waitUntil:'domcontentloaded',timeout:30000});
    await page.locator('body').waitFor();
    await page.waitForFunction(()=>/START YOUR JOURNEY|Scan QR|Malaysia AI Interactive Guide/i.test(document.body.innerText),null,{timeout:15000});
  }
  await check('G4',async()=>{
    await landing();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1),'Horizontal overflow');
  });
  await check('G2',async()=>{
    await landing();
    await page.waitForFunction(()=>!!navigator.serviceWorker?.controller,null,{timeout:30000});
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>!!navigator.serviceWorker?.controller,null,{timeout:30000});
  });
  await check('G3',async()=>{
    assert.ok(await page.evaluate(()=>!!navigator.serviceWorker?.controller),'Service worker not controlling page');
    const cdp = await context.newCDPSession(page);
    await cdp.send('Network.enable');
    const offline = flag => cdp.send('Network.emulateNetworkConditions',{offline:flag,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    try {
      await offline(true);
      await page.reload({waitUntil:'domcontentloaded',timeout:15000});
      await page.waitForFunction(()=>/START YOUR JOURNEY|Scan QR|Malaysia AI Interactive Guide/i.test(document.body.innerText),null,{timeout:10000});
    } finally { await offline(false); await cdp.detach(); }
  });
} catch (e) {
  // Browser/environment failure does not manufacture passes.
  console.error('Live preflight could not finish:',e.name);
} finally {
  await browser?.close().catch(()=>{});
  let commit = 'unknown';
  try { commit=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(); } catch {}
  const report=writeAcceptanceReport(dir,{base,localHarnessCommit:commit,mode:'partial-public-shell',deployedCommit:'unverified'},cases,outcomes);
  console.log(JSON.stringify(report.counts), 'Release ready:',report.releaseReady,'Report:',dir);
  process.exitCode=report.releaseReady?0:1;
}
