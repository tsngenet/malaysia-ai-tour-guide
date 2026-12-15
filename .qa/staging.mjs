/**
 * Read-only QA of the Cloudflare staging deployment. No sign-in, no writes.
 */
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';

const BASE = (process.env.STAGING_URL || process.argv[2] || 'https://maig-staging.pages.dev').replace(/\/$/, '');
const OUT = 'qa-records/qa-pass-2026-12-14';
mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const results = [];
const t = async (name, fn) => {
  try { await fn(); pass++; results.push(['PASS', name, '']); console.log(`  ✓ ${name}`); }
  catch (e) { fail++; results.push(['FAIL', name, e.message.split('\n')[0]]); console.error(`  ✗ ${name}\n    ${e.message.split('\n')[0]}`); }
};
const note = (name, detail) => { results.push(['INFO', name, detail]); console.log(`  · ${name}: ${detail}`); };

const browser = await chromium.launch({ args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const consoleErrors = [], failed = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
page.on('requestfailed', (r) => failed.push(`${r.url().slice(0, 120)} :: ${r.failure()?.errorText}`));

try {
  console.log('Cloudflare staging read-only pass');

  await t('S1 landing page renders at phone width', async () => {
    const res = await page.goto(BASE, { waitUntil: 'networkidle' });
    note('status', String(res.status()));
    await page.waitForSelector('text=/START YOUR JOURNEY/i', { timeout: 20000 });
    const assets = await page.evaluate(() => Array.from(document.scripts).map((s) => s.src).concat(Array.from(document.querySelectorAll('link[rel=stylesheet]')).map((l) => l.href)));
    note('build assets', assets.map((a) => a.split('/').pop()).join(', '));
    const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    note('overflow 390px', `${over.sw}/${over.cw}`);
    await page.screenshot({ path: `${OUT}/20-staging-landing-390.png`, fullPage: true });
    assert.ok(over.sw <= over.cw + 1, `overflow ${over.sw} > ${over.cw}`);
  });

  await t('S2 no console errors or failed requests on load', async () => {
    note('console errors', consoleErrors.length ? consoleErrors.slice(0, 4).join(' | ') : 'none');
    note('failed requests', failed.length ? failed.slice(0, 4).join(' | ') : 'none');
    assert.equal(consoleErrors.length, 0, consoleErrors[0]);
  });

  await t('S3 service worker registers and takes control', async () => {
    const first = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      const reg = await Promise.race([
        navigator.serviceWorker.ready.then(() => 'ready'),
        new Promise((r) => setTimeout(() => r('timeout'), 15000))
      ]);
      return reg;
    });
    let controlled = await page.evaluate(() => !!navigator.serviceWorker?.controller);
    for (let i = 0; i < 2 && !controlled; i++) {
      await page.reload({ waitUntil: 'networkidle' });
      await page.waitForTimeout(2000);
      controlled = await page.evaluate(() => !!navigator.serviceWorker?.controller);
    }
    note('sw', `ready=${first} controlled=${controlled}`);
    assert.equal(first, 'ready', 'service worker never became ready');
    assert.ok(controlled, 'service worker never controls the page');
  });

  // Offline must be emulated through the DevTools protocol. Playwright's
  // context.setOffline() fails HTTPS navigations in the network service before
  // the service worker sees them, which reports a blank page for a healthy
  // worker; CDP Network.emulateNetworkConditions is the faithful emulation.
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  const setOffline = (offline) => cdp.send('Network.emulateNetworkConditions', {
    offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1
  });

  await t('S4 offline reload still serves the app shell', async () => {
    await setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(1500);
    const txt = (await page.locator('body').innerText().catch(() => '')).trim();
    note('offline body', txt.replace(/\n+/g, ' / ').slice(0, 200));
    await page.screenshot({ path: `${OUT}/21-staging-offline.png`, fullPage: true });
    assert.ok(txt.length > 20, 'blank page offline');
    assert.match(txt, /START YOUR JOURNEY/i, 'offline shell is missing the landing screen');
  });

  await t('S4b reconnect recovers live behaviour', async () => {
    await setOffline(false);
    await page.reload({ waitUntil: 'networkidle' });
    const txt = await page.locator('body').innerText();
    assert.match(txt, /ENTER TOUR CODE|START YOUR JOURNEY/i, 'app did not recover after reconnect');
    note('reconnect', 'shell reloaded online after offline reload');
  });

  await t('S4c upgrade from a previously cached version purges the old cache', async () => {
    const before = await page.evaluate(async () => {
      const reg = await navigator.serviceWorker.getRegistration();
      const names = await caches.keys();
      const stale = await caches.open('mytguide-shell-previousversion');
      await stale.put('/stale-probe.txt', new Response('old build artefact'));
      await reg.unregister();
      return { names, staleSeeded: (await (await caches.open('mytguide-shell-previousversion')).keys()).length };
    });
    note('caches before upgrade', before.names.join(', '));
    assert.ok(before.staleSeeded === 1, 'could not seed the previous-version cache');
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 });
    await page.waitForTimeout(1500);
    const after = await page.evaluate(() => caches.keys());
    note('caches after upgrade', after.join(', '));
    assert.ok(!after.includes('mytguide-shell-previousversion'), `stale cache survived upgrade: ${after.join(', ')}`);
    await setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await page.waitForTimeout(1200);
    const txt = (await page.locator('body').innerText().catch(() => '')).trim();
    assert.match(txt, /START YOUR JOURNEY/i, 'app not usable offline after an upgrade');
    await setOffline(false);
    await page.reload({ waitUntil: 'networkidle' });
  });

  await t('S5 invalid tour code is rejected with a clear message', async () => {
    await page.getByRole('button', { name: /enter tour code/i }).click();
    const input = page.getByPlaceholder(/MYTG/i);
    await input.fill('QA-NOPE-0000');
    // Scope the submit to the code form itself. A page-wide /join|start/i locator
    // also matches the header "Start Journey" and hero "START YOUR JOURNEY"
    // buttons, which would silently start the default tour and hide a real defect.
    const codeForm = input.locator('xpath=ancestor::form[1]');
    const submit = codeForm.getByRole('button', { name: /^Join Tour/ });
    assert.equal(await submit.count(), 1, 'code form has no single "Join Tour" submit');
    const submitName = (await submit.innerText()).trim();
    note('submit control', `${submitName} (inside the code form)`);
    await submit.click();
    await page.waitForTimeout(3000);
    const body = await page.locator('body').innerText();
    note('invalid-code response', body.replace(/\n+/g, ' / ').slice(0, 220));
    await page.screenshot({ path: `${OUT}/22-staging-invalid-code.png`, fullPage: true });
    assert.match(body, /not found|invalid|no tour/i);
    // No access to any tour: still on the landing route, no live-tour chrome.
    assert.ok(!/START LIVE TOUR/i.test(body), 'invalid code opened the live tour screen');
    assert.equal(new URL(page.url()).pathname, '/', `invalid code navigated to ${page.url()}`);
    assert.match(await input.inputValue(), /QA-NOPE-0000/, 'code input lost the rejected code');
  });

  await t('S6 /health reports ok from the deployment', async () => {
    const j = await page.evaluate(async () => (await fetch('/health')).json());
    note('health', JSON.stringify(j));
    assert.equal(j.ok, true);
  });

  await t('S7 tap targets meet the WCAG 2.5.8 minimum (24x24) and CTAs reach 44 px', async () => {
    const targets = await page.evaluate(() => Array.from(document.querySelectorAll('button, a, [role=button], input[type=submit]')).map((el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return {
        t: (el.innerText || el.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 30),
        tag: el.tagName, h: Math.round(r.height), w: Math.round(r.width),
        display: style.display, inline: style.display === 'inline'
      };
    }).filter((x) => x.h > 0 && x.w > 0 && !x.inline));
    note('all targets', targets.map((x) => `${x.t || x.tag}:${x.w}x${x.h}`).join(' | '));
    const underMin = targets.filter((x) => x.h < 24 || x.w < 24);
    const underCta = targets.filter((x) => x.tag === 'BUTTON' && x.h < 44);
    note('below 24x24', underMin.length ? JSON.stringify(underMin) : 'none');
    note('buttons below 44 px tall', underCta.length ? JSON.stringify(underCta) : 'none');
    assert.equal(underMin.length, 0, `${underMin.length} target(s) below the 24x24 minimum: ${JSON.stringify(underMin.slice(0, 4))}`);
    assert.equal(underCta.length, 0, `${underCta.length} button(s) below 44 px tall: ${JSON.stringify(underCta.slice(0, 4))}`);
  });

  await t('S8 landscape/desktop width has no overflow', async () => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(600);
    const over = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    await page.screenshot({ path: `${OUT}/23-staging-landing-1280.png`, fullPage: true });
    assert.ok(over.sw <= over.cw + 1, `overflow ${over.sw} > ${over.cw}`);
  });
} finally {
  console.log(`\nStaging read-only pass: ${pass} passed, ${fail} failed`);
  const rows = results.map((r) => `${r[0]}\t${r[1]}\t${r[2]}`).join('\n');
  console.log('\n---RESULT-LINES---\n' + rows + '\n---END---');
  await browser.close();
  process.exitCode = fail ? 1 : 0;
}
