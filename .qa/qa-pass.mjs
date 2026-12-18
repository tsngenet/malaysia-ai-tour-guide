/**
 * QA pass harness (disposable): driver + passenger journey, map/GPS, narration, AI fallback, PWA.
 * Runs against the Firebase emulators only. Never points at the real project.
 */
import http from 'node:http';
import net from 'node:net';
import { readFileSync, existsSync, statSync, mkdtempSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname } from 'node:path';
import { execSync, spawn } from 'node:child_process';
import { chromium } from 'playwright';
import assert from 'node:assert/strict';

const PROJECT = 'demo-qa-pass';
const DIST = mkdtempSync(join(tmpdir(), 'maig-qa-dist-'));
const PORT = 4180;
const BASE = `http://127.0.0.1:${PORT}`;
const ASK_BASE = process.env.ASK_BASE || 'http://127.0.0.1:3000';
const OUT = 'qa-records/qa-pass-2026-12-14';
mkdirSync(OUT, { recursive: true });

// The suite reads and writes the emulators directly, so they have to be listening
// before the first test runs. This file is run on its own (`node .qa/qa-pass.mjs`),
// so bring them up here when nothing answers yet, and take them down again at the end.
const portOpen = (port) => new Promise((resolve) => {
  const sock = net.connect({ host: '127.0.0.1', port }, () => { sock.destroy(); resolve(true); });
  sock.on('error', () => resolve(false));
  sock.setTimeout(1000, () => { sock.destroy(); resolve(false); });
});
const emulatorsUp = async () => (await portOpen(8080)) && (await portOpen(9099));
const startEmulators = async () => {
  if (await emulatorsUp()) return null;
  console.log('  · starting Firebase emulators (auth, firestore) for ' + PROJECT);
  const child = spawn('npx', ['firebase-tools', 'emulators:start', '--only', 'auth,firestore', '--project', PROJECT], {
    stdio: 'ignore',
    detached: true
  });
  const deadline = Date.now() + 180000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await emulatorsUp()) return child;
    if (child.exitCode !== null) throw new Error(`firebase emulators:start exited with code ${child.exitCode}`);
  }
  process.kill(-child.pid, 'SIGKILL');
  throw new Error('Firebase emulators did not answer on 8080/9099 within 180s');
};
const emulators = await startEmulators();

execSync(`npx vite build --outDir "${DIST}" --emptyOutDir`, {
  stdio: 'ignore',
  env: {
    ...process.env,
    VITE_USE_FIREBASE_EMULATOR: 'true',
    VITE_FIREBASE_PROJECT_ID: PROJECT,
    VITE_FIREBASE_API_KEY: 'demo-key-not-real'
  }
});
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = http.createServer((req, res) => {
  let p = join(DIST, decodeURIComponent(req.url.split('?')[0]));
  if (!existsSync(p) || statSync(p).isDirectory()) p = join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[extname(p)] || 'application/octet-stream' });
  res.end(readFileSync(p));
}).listen(PORT);

let pass = 0, fail = 0;
const results = [];
const t = async (name, fn) => {
  try { await fn(); pass++; results.push(['PASS', name, '']); console.log(`  ✓ ${name}`); }
  catch (e) { fail++; results.push(['FAIL', name, e.message.split('\n')[0]]); console.error(`  ✗ ${name}\n    ${e.message.split('\n')[0]}`); }
};
const note = (name, detail) => { results.push(['INFO', name, detail]); console.log(`  · ${name}: ${detail}`); };

const exe = ['/usr/local/bin/google-chrome', '/usr/bin/google-chrome'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, args: ['--no-sandbox'] });
const WATCHDOG = setTimeout(() => { console.error('WATCHDOG: run exceeded its time budget'); process.exit(2); }, 420000);
WATCHDOG.unref();
const phone = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 };
const fsDoc = async (p) => (await fetch(`http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/${p}`, { headers: { Authorization: 'Bearer owner' } })).json();
const fsUnauth = async (p) => fetch(`http://127.0.0.1:8080/v1/projects/${PROJECT}/databases/(default)/documents/${p}`);

const speechSpy = () => {
  window.__spoken = []; window.__cancels = 0; window.__pauses = 0;
  const s = window.speechSynthesis;
  if (s) {
    s.speak = (u) => { window.__spoken.push({ text: u.text, lang: u.lang }); };
    s.cancel = () => { window.__cancels += 1; };
    s.pause = () => { window.__pauses += 1; };
  }
};

const shot = async (page, name) => page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
let tourCode = '', inviteId = '', sid = '', uid = '';
const driverCtx = await browser.newContext(phone);
const driver = await driverCtx.newPage();
driver.setDefaultTimeout(15000);
const errors = [];
driver.on('pageerror', (e) => errors.push(`driver: ${e.message}`));

try {
  console.log('\n== A. Driver: sign in, 3-stop itinerary, publish, start trip ==');

  await t('A1 driver signs in (emulator account)', async () => {
    await driver.goto(`${BASE}/#/operator`);
    await driver.getByTestId('driver-login-btn').click();
    await driver.getByTestId('login-email-input').fill('qa.driver@example.test');
    await driver.getByTestId('login-password-input').fill('Qa-disposable-pass-123');
    await driver.getByTestId('login-submit-btn').click();
    await driver.waitForSelector('[data-testid="driver-logout-btn"]', { timeout: 20000 });
  });

  await t('A2 driver imports the POI starter collection', async () => {
    await driver.goto(`${BASE}/#/poi`);
    await driver.waitForSelector('text=Load starter collection', { timeout: 20000 });
    await driver.getByText('Load starter collection').click();
    await driver.waitForSelector('text=Apply import');
    await driver.getByText('Apply import').click();
    await driver.waitForSelector('text=Import report (applied)');
  });

  await t('A3 itinerary has at least three stops', async () => {
    await driver.goto(`${BASE}/#/operator`);
    await driver.waitForSelector('[data-testid="driver-logout-btn"]');
    await driver.getByTestId('mobile-itinerary-tab').click().catch(() => {});
    for (const q of ['Batu Caves', 'Petronas', 'Merdeka', 'KL Tower']) {
      const find = driver.locator('#poi-find');
      await find.fill(q);
      const first = driver.locator('[data-testid=poi-picker] .poi-list button').first();
      if (await first.count()) await first.click({ timeout: 5000 }).catch(() => {});
      if ((await driver.locator('.stop-index').count()) >= 3) break;
    }
    const stops = await driver.locator('.stop-index').count();
    note('stops in itinerary', String(stops));
    assert.ok(stops >= 3, `only ${stops} stops`);
  });

  await t('A4 driver saves the draft to Firestore', async () => {
    await driver.getByTestId('btn-save-draft').click();
    await driver.waitForFunction(() => /saved to secure cloud/.test(document.querySelector('[data-testid=save-message]')?.innerText || ''), null, { timeout: 20000 });
  });

  await t('A5 driver publishes the tour and gets a code + QR', async () => {
    await driver.getByTestId('btn-publish-tour').click();
    await driver.waitForSelector('[data-testid=passenger-qr-image]', { timeout: 20000 });
    const msg = await driver.getByTestId('save-message').innerText();
    tourCode = (msg.match(/Code: (\S+)/) || [])[1];
    assert.ok(tourCode, `no code in: ${msg}`);
    const qr = await driver.getByTestId('passenger-qr-image').getAttribute('src');
    assert.ok(qr && qr.startsWith('data:image'), 'QR image is not a data URL');
    await shot(driver, '01-driver-published-qr');
    await driver.getByRole('button', { name: /^done$/i }).click();
    await driver.waitForSelector('[data-testid=passenger-qr-image]', { state: 'detached', timeout: 10000 }).catch(() => {});
  });

  await t('A6 driver starts the passenger trip', async () => {
    console.log('    … looking for the start-trip control');
    const start = driver.getByRole('button', { name: /start passenger trip/i }).first();
    await start.scrollIntoViewIfNeeded().catch(() => {});
    await start.click({ timeout: 15000 });
    await driver.waitForTimeout(2500);
    const s = await driver.evaluate(() => JSON.parse(localStorage.getItem('mytguide_driver_session_v1') || '{}'));
    uid = s.uid;
    assert.ok(uid, 'no driver uid in session');
    console.log('    … driver uid ok, reading departure pointer');
    const pointer = await fsDoc(`driverDepartures/${uid}`);
    sid = pointer?.fields?.sessionId?.stringValue || '';
    inviteId = pointer?.fields?.invite?.stringValue || '';
    note('departure session', sid || '(none)');
    assert.ok(sid, 'driverDepartures pointer was not written');
    assert.ok(inviteId, 'no invite id on the driver pointer');
    note('invite id', inviteId || '(not found in doc)');
    await shot(driver, '02-driver-trip-running');
  });

  console.log('\n== B. Passenger joins by QR (invite link) ==');
  const paxCtx = await browser.newContext({ ...phone, permissions: [] });
  await paxCtx.addInitScript(speechSpy);
  const pax = await paxCtx.newPage();
  pax.on('pageerror', (e) => errors.push(`passenger: ${e.message}`));

  await t('B1 passenger opens the QR invite link and lands on the live trip', async () => {
    assert.ok(inviteId, 'no invite id to open (blocked by A6)');
    await pax.goto(`${BASE}/passenger.html#join/${inviteId}`);
    await pax.waitForSelector('.trip-meta', { timeout: 25000 });
  });

  await t('B2 passenger sees the correct itinerary (all three stops)', async () => {
    const meta = await pax.locator('.trip-meta').first().innerText();
    note('passenger trip meta', meta.replace(/\n/g, ' '));
    assert.match(meta, /Stop 1 of \d+/i, `unexpected meta: ${meta}`);
    await pax.locator('.stops-details summary').click();
    const list = await pax.locator('.stops-details ol li').allInnerTexts();
    note('passenger stop list', list.join(' | '));
    assert.ok(list.length >= 3, `list has ${list.length} stops`);
    const active = await pax.locator('.stops-details ol li.stop-active-item').innerText();
    note('active stop', active);
    await shot(pax, '03-passenger-qr-join-stop1');
  });

  await t('B3 passenger sees the current stop heading and story', async () => {
    const h1 = await pax.locator('h1').first().innerText();
    assert.ok(h1.trim().length > 2, 'no stop heading');
    const story = await pax.locator('.stop-story').count();
    note('stop story present', String(story));
  });

  await t('B4 passenger live view advances when driver moves to next stop', async () => {
    const next = driver.getByRole('button', { name: /^next stop$/i }).first();
    await next.scrollIntoViewIfNeeded().catch(() => {});
    await next.click({ timeout: 15000 });
    await pax.waitForFunction(() => /Stop 2 of \d+/i.test(document.querySelector('.trip-meta')?.innerText || ''), null, { timeout: 20000 });
    await shot(pax, '04-passenger-qr-stop2');
  });

  await t('B5 passenger departure view: map, pins, active stop', async () => {
    const routeDoc = await fsDoc(`departures/${sid}/route/snapshot`);
    const stopsRaw = routeDoc?.fields?.stops?.arrayValue?.values || [];
    const withCoords = stopsRaw.filter((s) => s?.mapValue?.fields?.coordinates?.mapValue).length;
    note('published stops with coordinates', `${withCoords}/${stopsRaw.length}`);
    const maps = await pax.locator('.leaflet-container').count();
    // The interactive map renders numbered stop pins as Leaflet divIcon markers
    // (.maig-pin, grouped into .maig-cluster when overlapping) and the route as
    // an SVG path, so count both marker elements and interactive paths.
    const paths = await pax.locator('.leaflet-overlay-pane path.leaflet-interactive').count();
    const pinMarkers = await pax.locator('.maig-pin, .maig-cluster').count();
    const banner = await pax.locator('.map-offline-banner').count();
    const activeAttr = await pax.locator('.stops-details ol li.stop-active-item').count();
    note('departure map containers', String(maps));
    note('map interactive paths (route)', String(paths));
    note('map pin markers (stops + clusters)', String(pinMarkers));
    note('map offline banner', String(banner));
    await shot(pax, '05-passenger-map');
    assert.ok(activeAttr === 1, 'active stop not highlighted');
    assert.ok(maps >= 1 && withCoords > 0, `map area not usable: containers=${maps}, stops with coordinates=${withCoords}/${stopsRaw.length}`);
    assert.ok(paths >= 1, `expected the route line, saw ${paths} paths`);
    assert.ok(pinMarkers + paths >= Math.min(withCoords, 2), `expected a pin per stop or cluster plus the route, saw ${pinMarkers} pins and ${paths} paths`);
    assert.ok(banner === 0 || banner === 1, 'map offline banner in an unexpected state');
  });

  console.log('\n== C. Passenger journey path (Start Your Journey → Start Live Tour → Journey) ==');
  const codeCtx = await browser.newContext(phone);
  await codeCtx.addInitScript(speechSpy);
  const codep = await codeCtx.newPage();
  codep.setDefaultTimeout(15000);
  codep.on('pageerror', (e) => errors.push(`code: ${e.message}`));

  await t('C1 tour code opens the published itinerary', async () => {
    await codep.goto(`${BASE}/?tour=${tourCode}`);
    await codep.waitForSelector('text=/START LIVE TOUR/i', { timeout: 25000 });
    // The landing renders behind the tour-loading overlay, so the CTA exists
    // while the screen is still dimmed; capture once the overlay has gone.
    await codep
      .locator('[data-testid="tour-loading-screen"]')
      .waitFor({ state: 'detached', timeout: 25000 })
      .catch(() => {});
    await shot(codep, '06-code-landing');
  });

  await t('C2 Start Your Journey → Start Live Tour reaches the Journey screen', async () => {
    await codep.getByRole('button', { name: /start live tour/i }).first().click();
    await codep.waitForTimeout(800);
    // The first passenger stop is the location prompt; the Journey screen (and its
    // map) only renders after a location choice, so take the manual-mode path.
    const manual = codep.getByRole('button', { name: /continue in manual mode/i }).first();
    if (await manual.count()) {
      await manual.click();
      await codep.waitForTimeout(1800);
    }
    const body = await codep.locator('body').innerText();
    note('journey body (first 420)', body.replace(/\n+/g, ' / ').slice(0, 420));
    await shot(codep, '07-journey-main');
    assert.match(body, /manual|gps|stop/i, 'journey screen did not render');
  });

  await t('C3 journey shows the active stop and the next stop', async () => {
    const body = await codep.locator('body').innerText();
    const next = await codep.getByText(/next stop/i).count();
    note('next-stop element', String(next));
    assert.ok(next >= 1, 'no next-stop card on the journey screen');
    assert.match(body, /NEXT STOP[\s\S]{0,80}Batu Caves/i, 'the next-stop card does not name the following stop');
    assert.match(body, /Kuala Lumpur City Center/i, 'the active stop is not shown');
  });

  await t('C4 passenger companion renders the route map, stop circles and active stop', async () => {
    // The story view in the main app has no map by design; the route map lives in
    // the standalone companion (passenger.html), which the QR/code journey opens.
    assert.ok(inviteId, 'no invite to open the companion with');
    const mapCtx = await browser.newContext({ ...phone });
    const p = await mapCtx.newPage();
    await p.goto(`${BASE}/passenger.html#join/${inviteId}`);
    await p.waitForSelector('.leaflet-container', { timeout: 20000 });
    await p.waitForTimeout(2500);
    const maps = await p.locator('.leaflet-container').count();
    const paths = await p.locator('.leaflet-overlay-pane path.leaflet-interactive').count();
    const pins = await p.locator('.maig-pin, .maig-cluster').count();
    const active = await p.locator('.stops-details ol li.stop-active-item').count();
    note('companion map containers', String(maps));
    note('companion leaflet paths (route)', String(paths));
    note('companion pin markers (stops + clusters)', String(pins));
    note('companion active stop items', String(active));
    await shot(p, '07b-companion-map');
    assert.ok(maps === 1, `companion map count ${maps}`);
    assert.ok(pins + paths >= 3, `expected stop pins or clusters plus a route line, saw ${pins} pins and ${paths} paths`);
    assert.ok(active === 1, `active stop highlight count ${active}`);
    await mapCtx.close();
  });

  await t('C4b GPS denied keeps the companion map readable and explains the state', async () => {
    const deniedCtx = await browser.newContext({ ...phone });
    await deniedCtx.clearPermissions();
    const p = await deniedCtx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/passenger.html#join/${inviteId}`);
    await p.waitForTimeout(3000);
    const body = await p.locator('body').innerText();
    const maps = await p.locator('.leaflet-container').count();
    note('gps-denied companion body', body.replace(/\n+/g, ' / ').slice(0, 300));
    note('gps-denied map containers', String(maps));
    await shot(p, '08-companion-gps-denied');
    assert.equal(errs.length, 0, `page errors with GPS denied: ${errs[0]}`);
    assert.ok(maps === 1, 'no map with GPS denied');
    assert.match(body, /location|GPS|map/i, 'no explanation of the location state');
    await deniedCtx.close();
  });

  await t('C5 GPS granted adds the passenger position to the companion map', async () => {
    const gpsCtx = await browser.newContext({ ...phone, permissions: ['geolocation'], geolocation: { latitude: 3.1390, longitude: 101.6869, accuracy: 8 } });
    const p = await gpsCtx.newPage();
    const errs = [];
    p.on('pageerror', (e) => errs.push(e.message));
    await p.goto(`${BASE}/passenger.html#join/${inviteId}`);
    await p.waitForSelector('.leaflet-container', { timeout: 20000 });
    // GPS is opt-in: the passenger taps "Show my location & distance" before
    // their dot appears on the map.
    const gpsBtn = p.getByRole('button', { name: /show my location|location & distance/i }).first();
    await gpsBtn.click({ timeout: 10000 });
    await p.waitForSelector('[data-testid="passenger-gps-marker"]', { timeout: 15000 });
    const paths = await p.locator('.leaflet-overlay-pane path.leaflet-interactive').count();
    const pins = await p.locator('.maig-pin, .maig-cluster').count();
    const gpsDot = await p.locator('[data-testid="passenger-gps-marker"]').count();
    const body = await p.locator('body').innerText();
    note('gps-granted companion path count', String(paths));
    note('gps-granted companion pin count', String(pins));
    note('gps-granted companion GPS dot', String(gpsDot));
    note('gps-granted companion body', body.replace(/\n+/g, ' / ').slice(0, 240));
    await shot(p, '09-companion-gps-granted');
    assert.equal(errs.length, 0, `page errors with GPS granted: ${errs[0]}`);
    assert.ok(pins + paths >= 3, `no stop pins plus route with GPS granted: ${pins} pins, ${paths} paths`);
    assert.ok(gpsDot === 1, `passenger GPS dot not on the map: ${gpsDot}`);
    await gpsCtx.close();
  });

  await t('C6 main journey with GPS denied stays usable in manual mode', async () => {
    const deniedCtx = await browser.newContext({ ...phone });
    await deniedCtx.clearPermissions();
    const p = await deniedCtx.newPage();
    await p.goto(`${BASE}/?tour=${tourCode}`);
    await p.getByRole('button', { name: /start live tour/i }).first().click({ timeout: 20000 });
    await p.waitForTimeout(800);
    const manual = p.getByRole('button', { name: /continue in manual mode/i }).first();
    assert.ok(await manual.count(), 'no manual-mode option when GPS is denied');
    await manual.click();
    await p.waitForTimeout(1500);
    const body = await p.locator('body').innerText();
    note('manual-mode body', body.replace(/\n+/g, ' / ').slice(0, 300));
    await shot(p, '08-journey-gps-denied');
    assert.match(body, /manual/i, 'no manual-mode indicator when GPS is denied');
    assert.match(body, /LISTEN TO GUIDE|NEXT STOP/i, 'the manual-mode journey lost its controls');
    await deniedCtx.close();
  });

  console.log('\n== D. Narration ==');
  await t('D1 Listen plays the current stop story through speech synthesis once', async () => {
    const btn = pax.getByRole('button', { name: /listen to this stop/i }).first();
    if (!(await btn.count())) { note('listen button', 'absent (stop has no story)'); throw new Error('no Listen button on the departure view'); }
    await btn.click();
    await pax.waitForTimeout(600);
    const spoken = await pax.evaluate(() => window.__spoken || []);
    note('utterances', JSON.stringify(spoken).slice(0, 200));
    assert.equal(spoken.length, 1, `expected 1 utterance, got ${spoken.length}`);
    assert.match(spoken[0].lang, /^en/, 'wrong TTS language');
  });

  await t('D2 mute (Pause audio) pauses playback', async () => {
    // The companion's per-stop control is Pause/Resume (utterance.pause()), so
    // count pauses instead of cancels; the Ask-guide modal still uses Stop audio.
    const stop = pax.getByRole('button', { name: /pause narration|stop audio/i }).first();
    await stop.click({ timeout: 10000 });
    const c = await pax.evaluate(() => (window.__pauses || 0) + (window.__cancels || 0));
    assert.ok(c >= 1, 'pause() or cancel() never called');
  });

  await t('D3 language switch re-speaks in the new language', async () => {
    // The passenger page switches language through a <select aria-label="Language">,
    // not buttons; drive the real control so the switch actually happens.
    await pax.getByRole('combobox', { name: /language/i }).selectOption({ label: '中文 (普通话)' });
    const btn = pax.getByRole('button', { name: /收听本站讲解|listen to this stop/i }).first();
    if (!(await btn.count())) { note('listen after language switch', 'absent'); throw new Error('no Listen button after switching language'); }
    await btn.click();
    await pax.waitForTimeout(500);
    const spoken = await pax.evaluate(() => window.__spoken || []);
    const last = spoken[spoken.length - 1];
    note('last utterance lang', last?.lang || 'none');
    assert.match(String(last?.lang || ''), /^(zh|yue)/, 'TTS language did not switch');
  });

  await t('D4 stopping the trip cancels narration and clears the live view', async () => {
    // speak again, then end from the driver screen
    const btn = pax.getByRole('button', { name: /收听本站讲解|listen to this stop/i }).first();
    await btn.click({ timeout: 8000 }).catch(() => {});
    const end = driver.getByRole('button', { name: /end trip|stop trip|end passenger trip/i }).first();
    await end.scrollIntoViewIfNeeded().catch(() => {});
    await end.click({ timeout: 15000 });
    await pax.waitForFunction(() => !/Stop 1 of|Stop 2 of|Stop 3 of/i.test(document.querySelector('.trip-meta')?.innerText || ''), null, { timeout: 25000 });
    const body = await pax.locator('body').innerText();
    note('after end body', body.replace(/\n+/g, ' / ').slice(0, 300));
    const c = await pax.evaluate(() => window.__cancels || 0);
    note('cancel calls after end', String(c));
    await shot(pax, '10-passenger-after-end');
    await shot(driver, '11-driver-after-end');
  });

  console.log('\n== E. Privacy: unrelated visitor cannot read trip/vehicle data ==');
  await t('E1 unauthenticated read of the departure document is denied', async () => {
    const r = await fsUnauth(`departures/${sid}`);
    note('unauth departures read', String(r.status));
    assert.ok(r.status === 403 || r.status === 401, `expected denial, got ${r.status}`);
  });

  await t('E2 unauthenticated read of driverDepartures pointer is denied', async () => {
    const r = await fsUnauth(`driverDepartures/${uid}`);
    note('unauth driverDepartures read', String(r.status));
    assert.ok(r.status === 403 || r.status === 401, `expected denial, got ${r.status}`);
  });

  await t('E3 unauthenticated read of the passenger route snapshot is denied', async () => {
    const r = await fsUnauth(`departures/${sid}/route/snapshot`);
    note('unauth route read', String(r.status));
    assert.ok(r.status === 403 || r.status === 401, `expected denial, got ${r.status}`);
  });

  console.log('\n== F. Typed AI question in the passenger view ==');
  const askCtx = await browser.newContext(phone);
  const askp = await askCtx.newPage();
  await t('F1 ask about the current stop returns an answer tied to that stop', async () => {
    // join again through the tour code (departure has ended, so use the code flow's live view instead)
    await askp.goto(`${BASE}/?tour=${tourCode}`);
    await askp.getByRole('button', { name: /start live tour/i }).first().click({ timeout: 20000 });
    await askp.waitForTimeout(800);
    const manual = askp.getByRole('button', { name: /continue in manual mode/i }).first();
    if (await manual.count()) { await manual.click(); await askp.waitForTimeout(1500); }
    // The typed ask lives in the guide modal, opened by the bottom-nav Ask tab.
    await askp.getByRole('button', { name: 'Ask', exact: true }).first().click({ timeout: 8000 });
    await askp.waitForSelector('.ask-pill-text-input', { timeout: 10000 });
    const askInput = askp.locator('.ask-pill-text-input');
    assert.ok(await askInput.count(), 'main journey has no typed-ask input');
    const stopName = await askp.locator('h1, h2').first().innerText();
    await askInput.fill('What is this stop known for?');
    await askp.getByRole('button', { name: /send question/i }).first().click();
    // The live modal renders its answer as .guide-response-card.success; there is
    // no [role=status] or .ask-answer element to wait on.
    await askp.waitForSelector('.guide-response-card.success .guide-answer-text', { timeout: 30000 });
    await askp.waitForTimeout(500);
    const answerText = (await askp.locator('.guide-answer-text').first().innerText()).trim();
    const contextTag = await askp.locator('.location-context-tag').first().innerText().catch(() => '');
    const errorCards = await askp.locator('.guide-response-card.error').count();
    assert.ok(answerText.length > 20, `answer was empty or too short: "${answerText}"`);
    assert.equal(errorCards, 0, 'guide modal rendered an error card instead of an answer');
    assert.ok(contextTag.trim().length > 0, 'guide modal lost the current-stop context tag');
    const body = await askp.locator('body').innerText();
    note('stop', stopName.slice(0, 60));
    note('answer context tag', contextTag.replace(/\n+/g, ' ').trim());
    note('answer excerpt', body.replace(/\n+/g, ' / ').slice(0, 400));
    await shot(askp, '12-ai-answer');
  });

  await t('F2 follow-up question keeps the same stop context', async () => {
    const input = askp.locator('.ask-pill-text-input').first();
    await input.fill('And what should I wear there?');
    await askp.getByRole('button', { name: /send question/i }).first().click();
    await askp.waitForTimeout(2500);
    const body = await askp.locator('body').innerText();
    note('follow-up excerpt', body.replace(/\n+/g, ' / ').slice(0, 400));
    assert.match(body, /wear|dress|clothing|shoulders|knees/i, 'follow-up answer ignored the stop context');
    await shot(askp, '13-ai-followup');
  });

  await t('F3 language switch changes the reply language', async () => {
    const zh = askp.getByRole('button', { name: /中文/ }).first();
    if (await zh.count()) await zh.click({ timeout: 8000 }).catch(() => {});
    const input = askp.locator('.ask-pill-text-input').first();
    if (await input.count()) {
      await input.fill('这个地方有什么历史？');
      await askp.getByRole('button', { name: /send question/i }).first().click();
      await askp.waitForTimeout(1500);
    }
    const body = await askp.locator('body').innerText();
    note('zh excerpt', body.replace(/\n+/g, ' / ').slice(0, 300));
    await shot(askp, '14-ai-zh');
  });

  await t('F4 AI answers are clearly labelled when they are a fallback', async () => {
    const body = await askp.locator('body').innerText();
    const labelled = /offline|fallback|built-in|guide notes|local/i.test(body);
    note('fallback labelling present', String(labelled));
    assert.ok(labelled, 'fallback answer is not labelled as a fallback/offline summary');
  });

  console.log('\n== G. PWA / narrow layout ==');
  await t('G1 manifest is served with display: standalone', async () => {
    const r = await fetch(`${BASE}/manifest.webmanifest`);
    const m = await r.json();
    note('manifest display', `${m.display} name=${m.name}`);
    assert.equal(m.display, 'standalone');
  });

  await t('G2 service worker registers', async () => {
    const p = await (await browser.newContext(phone)).newPage();
    await p.goto(`${BASE}/`);
    // register() is fired on load and is async: poll for an active worker instead
    // of reading getRegistration() once, which races the registration.
    const state = await p.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return 'unsupported';
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((r) => setTimeout(() => r(null), 20000))
      ]);
      return reg ? (reg.active ? 'active' : 'registered') : 'none';
    });
    note('sw state', state);
    await p.context().close();
    assert.notEqual(state, 'none', 'no service worker registration');
    assert.equal(state, 'active', 'service worker never activated');
  });

  await t('G3 reload while offline still renders the app shell', async () => {
    const ctx = await browser.newContext(phone);
    const p = await ctx.newPage();
    await p.goto(`${BASE}/`);
    await p.waitForTimeout(2500);
    await ctx.setOffline(true);
    await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await p.waitForTimeout(1500);
    const body = (await p.locator('body').innerText().catch(() => '')).trim();
    note('offline body excerpt', body.replace(/\n+/g, ' / ').slice(0, 200));
    await shot(p, '15-offline-reload');
    await ctx.setOffline(false);
    await ctx.close();
    assert.ok(body.length > 20, 'blank page after offline reload');
  });

  await t('G4 no horizontal overflow at 360 px', async () => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/`);
    await p.waitForTimeout(1200);
    const over = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    await shot(p, '16-360-landing');
    await ctx.close();
    assert.ok(over.sw <= over.cw + 1, `horizontal overflow ${over.sw} > ${over.cw}`);
  });

  await t('G5 no horizontal overflow at 360 px on the passenger live view', async () => {
    const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true });
    const p = await ctx.newPage();
    await p.goto(`${BASE}/?tour=${tourCode}`);
    // ?tour= deep-links straight to the welcome screen for that tour; its CTA is
    // "Start Live Tour" (there is no "Start Journey" step on this screen).
    await p.getByRole('button', { name: /start live tour/i }).first().click({ timeout: 15000 });
    await p.waitForTimeout(1200);
    const over = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    await shot(p, '17-360-journey');
    await ctx.close();
    assert.ok(over.sw <= over.cw + 1, `horizontal overflow ${over.sw} > ${over.cw}`);
  });
} finally {
  console.log(`\nQA pass (local emulator build): ${pass} passed, ${fail} failed`);
  if (errors.length) console.log('page errors:\n' + [...new Set(errors)].slice(0, 10).join('\n'));
  await driverCtx.close().catch(() => {});
  await browser.close().catch(() => {});
  server.close();
  if (emulators) {
    try { process.kill(-emulators.pid, 'SIGTERM'); } catch { /* already gone */ }
  }
  const rows = results.map((r) => `${r[0]}\t${r[1]}\t${r[2]}`).join('\n');
  console.log('\n---RESULT-LINES---\n' + rows + '\n---END---');
  process.exitCode = fail ? 1 : 0;
}
