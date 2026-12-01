import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, writeBatch, updateDoc, getDocFromServer, serverTimestamp, Timestamp } from 'firebase/firestore';

const SCREENSHOT_DIR = join(process.cwd(), 'qa-records');
mkdirSync(SCREENSHOT_DIR, { recursive: true });

const VITE_PORT = 4178;
const BASE_URL = `http://127.0.0.1:${VITE_PORT}`;

async function startVite() {
  const proc = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--port', String(VITE_PORT), '--strictPort', '--host', '127.0.0.1'], {
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Vite startup timeout')), 20000);
    proc.stdout.on('data', (chunk) => {
      if (chunk.toString().includes(String(VITE_PORT))) {
        clearTimeout(timer);
        resolve();
      }
    });
    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      if (text.includes('EADDRINUSE')) {
        clearTimeout(timer);
        reject(new Error(`Port ${VITE_PORT} in use`));
      }
    });
  });
  return proc;
}

const env = await initializeTestEnvironment({
  projectId: 'demo-msiatguide-local',
  firestore: {
    host: '127.0.0.1',
    port: 8080,
    rules: readFileSync('firestore.rules', 'utf8')
  }
});

let viteProc;
let browser;

try {
  // Seed a live driver departure with 3 Malaysian stops
  const driverDb = env
    .authenticatedContext('driver-browser-1', { firebase: { sign_in_provider: 'password' } })
    .firestore();
  const sid = 'trip-browser-1';
  const invite = 'inv-browser-1';
  const tripRef = doc(driverDb, 'departures', sid);

  const batch = writeBatch(driverDb);
  batch.set(tripRef, {
    driver: 'driver-browser-1',
    status: 'active',
    index: 0,
    count: 3,
    started: serverTimestamp(),
    agencyId: '',
    agency: 'MAIG',
    form: ''
  });
  batch.set(doc(tripRef, 'route', 'snapshot'), {
    title: 'KL & Batu Caves Heritage Pilot',
    stops: [
      {
        title: 'Batu Caves',
        titles: { en: 'Batu Caves', ms: 'Gua Batu', zh: '黑风洞', yue: '黑風洞' },
        story: 'Iconic limestone hill and Hindu temple complex north of Kuala Lumpur.',
        stories: {
          en: 'Iconic limestone hill and Hindu temple complex north of Kuala Lumpur.',
          ms: 'Bukit batu kapur dan kompleks kuil Hindu terkenal di utara Kuala Lumpur.',
          zh: '吉隆坡以北著名的石灰岩洞穴与印度教圣地。',
          yue: '吉隆坡北邊好出名嘅石灰岩洞穴同印度教聖地。'
        },
        coordinates: { lat: 3.2379, lng: 101.684 }
      },
      {
        title: 'National Mosque (Masjid Negara)',
        titles: { en: 'National Mosque (Masjid Negara)', ms: 'Masjid Negara', zh: '国家清真寺', yue: '國家清真寺' },
        story: 'Modest dress covering shoulders and knees is required; purple robes are available.',
        coordinates: { lat: 3.1419, lng: 101.6917 }
      },
      {
        title: 'Merdeka Square',
        titles: { en: 'Merdeka Square', ms: 'Dataran Merdeka', zh: '独立广场', yue: '獨立廣場' },
        story: 'Historic independence square in central Kuala Lumpur.',
        coordinates: { lat: 3.1486, lng: 101.6937 }
      }
    ]
  });
  batch.set(doc(driverDb, 'departureInvites', invite), {
    sessionId: sid,
    expiresAt: Timestamp.fromMillis(Date.now() + 3600 * 1000)
  });
  batch.set(doc(driverDb, 'driverDepartures', 'driver-browser-1'), { sessionId: sid, invite });
  await batch.commit();

  viteProc = await startVite();
  browser = await chromium.launch({ channel: 'chrome', headless: true });

  // 1. Test GPS granted + responsive viewports (360, 390, 412, 768, 1280)
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    geolocation: { latitude: 3.21, longitude: 101.69 },
    permissions: ['geolocation']
  });
  const page = await ctx.newPage();

  // Mock OSM tiles with tiny 1x1 PNG so offline/online tests are deterministic and fast
  const blankPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
    'base64'
  );
  await page.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: blankPng })
  );

  await page.goto(`${BASE_URL}/passenger.html#join/${invite}`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="passenger-route-map"]', { timeout: 15000 });

  // Verify GPS & map controls
  await page.getByRole('button', { name: /Show my location/i }).click();
  await page.waitForSelector('.gps-status-bar', { timeout: 10000 });
  const gpsText = await page.locator('.gps-status-bar').innerText();
  assert.ok(gpsText.includes('km'), `Expected distance in km, got: ${gpsText}`);

  // Test map toolbar buttons & zoom
  await page.getByRole('button', { name: 'Fit route' }).click();
  await page.getByRole('button', { name: 'Current stop' }).click();
  await page.getByRole('button', { name: 'Zoom in' }).click();
  await page.getByLabel('Map zoom preset').selectOption('13');

  // Test multilingual switching (en -> ms -> zh -> yue)
  await page.getByLabel('Language').selectOption('ms');
  assert.equal(await page.locator('h1').innerText(), 'Gua Batu');
  await page.getByLabel('Language').selectOption('zh');
  assert.equal(await page.locator('h1').innerText(), '黑风洞');
  await page.getByLabel('Language').selectOption('yue');
  assert.equal(await page.locator('h1').innerText(), '黑風洞');
  await page.getByLabel('Language').selectOption('en');

  // Check responsive viewports & zero horizontal overflow
  const viewports = [
    { name: '360', width: 360, height: 800 },
    { name: '390', width: 390, height: 844 },
    { name: '412', width: 412, height: 915 },
    { name: '768', width: 768, height: 1024 },
    { name: '1280', width: 1280, height: 800 }
  ];
  for (const vp of viewports) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.waitForTimeout(250);
    const metrics = await page.evaluate(() => {
      const mapEl = document.querySelector('[data-testid="passenger-route-map"]');
      const rect = mapEl?.getBoundingClientRect();
      return {
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        mapWidth: rect?.width || 0,
        mapHeight: rect?.height || 0
      };
    });
    assert.ok(
      metrics.scrollWidth <= metrics.innerWidth,
      `Horizontal overflow at ${vp.name}px: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`
    );
    assert.ok(metrics.mapWidth > 200 && metrics.mapHeight >= 200, `Map failed to size at ${vp.name}px`);
    await page.screenshot({ path: join(SCREENSHOT_DIR, `passenger-${vp.name}.png`), fullPage: true });
  }

  // Test offline notice in 390px
  await page.setViewportSize({ width: 390, height: 844 });
  await ctx.setOffline(true);
  await page.evaluate(() => window.dispatchEvent(new Event('offline')));
  await page.waitForSelector('[data-testid="passenger-map-offline-notice"]', { timeout: 5000 });
  await page.screenshot({ path: join(SCREENSHOT_DIR, 'passenger-offline-390.png'), fullPage: true });
  await ctx.setOffline(false);
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(300);

  // Driver ends trip -> passenger transitions to post-trip Feedback
  await updateDoc(tripRef, { status: 'ended', ended: serverTimestamp() });
  await page.waitForSelector('form', { timeout: 10000 });
  const selects = page.locator('form select');
  await selects.nth(0).selectOption('5'); // driver rating
  await selects.nth(1).selectOption('4'); // journey rating
  await page.locator('form textarea').fill('  Smooth ride and clear guide!  ');
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await page.waitForSelector('text=Thank you. Your feedback has been recorded.', { timeout: 10000 });

  // Verify verbatim feedback in Firestore via driver/admin or member uid from hash
  const finalHash = await page.evaluate(() => location.hash);
  const uid = finalHash.split('/')[2];
  assert.ok(uid, 'Expected passenger UID in URL hash');
  const opDb = env
    .authenticatedContext('op-1', { firebase: { sign_in_provider: 'password' }, role: 'operator' })
    .firestore();
  const opRating = await getDocFromServer(doc(opDb, 'departures', sid, 'ratings', uid));
  assert.equal(opRating.data().stars, 5);
  assert.equal(opRating.data().journeyStars, 4);
  assert.equal(opRating.data().comment, '  Smooth ride and clear guide!  ');

  // 2. Test GPS permission denied in a fresh browser context
  const deniedCtx = await browser.newContext({
    viewport: { width: 390, height: 844 },
    permissions: []
  });
  const deniedPage = await deniedCtx.newPage();
  await deniedPage.addInitScript(() => {
    Object.defineProperty(navigator, 'geolocation', {
      value: {
        watchPosition: (_ok, err) => err({ code: 1, message: 'User denied Geolocation' }),
        clearWatch: () => {}
      }
    });
  });
  await deniedPage.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: blankPng })
  );

  // Start a new active trip for deniedCtx
  const sid2 = 'trip-browser-2';
  const inv2 = 'inv-browser-2';
  const b2 = writeBatch(driverDb);
  b2.set(doc(driverDb, 'departures', sid2), {
    driver: 'driver-browser-1',
    status: 'active',
    index: 0,
    count: 1,
    started: serverTimestamp(),
    agencyId: '',
    agency: 'MAIG',
    form: ''
  });
  b2.set(doc(driverDb, 'departures', sid2, 'route', 'snapshot'), {
    title: 'Denied GPS Test',
    stops: [{ title: 'Batu Caves', coordinates: { lat: 3.2379, lng: 101.684 } }]
  });
  b2.set(doc(driverDb, 'departureInvites', inv2), {
    sessionId: sid2,
    expiresAt: Timestamp.fromMillis(Date.now() + 3600 * 1000)
  });
  await b2.commit();

  await deniedPage.goto(`${BASE_URL}/passenger.html#join/${inv2}`, { waitUntil: 'domcontentloaded' });
  await deniedPage.waitForSelector('[data-testid="passenger-route-map"]', { timeout: 15000 });
  await deniedPage.getByRole('button', { name: /Show my location/i }).click();
  await deniedPage.waitForSelector('text=Location permission denied', { timeout: 5000 });

  console.log('PASS: Browser responsive (360/390/412/768/1280), GPS granted & denied, offline map notice, multilingual, and post-trip feedback verified.');
} finally {
  await browser?.close();
  viteProc?.kill();
  await env.cleanup();
}
