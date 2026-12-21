// Automated regression only. Uses disposable Postgres, a local Worker and
// intercepted Supabase Auth/REST traffic. No network traffic outside loopback.
import { PGlite } from '@electric-sql/pglite';
import { chromium } from 'playwright';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { onRequestPost } from '../functions/api/ask.js';
import jsQR from 'jsqr';
const { Miniflare } = await import(process.env.MINIFLARE_MODULE || 'miniflare');
const db = new PGlite();
const driverId = randomUUID(),
  bearer = randomUUID();
await db.exec(`create role authenticated;create role anon;create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
create function auth.jwt() returns jsonb language sql stable as $$select '{"is_anonymous":false}'::jsonb$$;
grant usage on schema auth to anon,authenticated;
insert into auth.users values('${driverId}');`);
for (const file of readdirSync('supabase/migrations').sort())
  await db.exec(readFileSync('supabase/migrations/' + file, 'utf8'));
const user = { id: driverId, email: 'test@example.test', is_anonymous: false, app_metadata: {} };
async function api(path, auth, p) {
  const driver = auth === 'Bearer ' + bearer;
  if (path === '/auth/v1/token')
    return {
      user,
      access_token: bearer,
      refresh_token: randomUUID(),
      token_type: 'bearer',
      expires_in: 3600,
    };
  if (path === '/auth/v1/user' && driver) return user;
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [driver ? driverId : '']);
    await tx.exec('set local role ' + (driver ? 'authenticated' : 'anon'));
    const q = async (sql, params) => (await tx.query(sql, params)).rows;
    if (path === '/rest/v1/maig_tour_drafts') {
      await q('insert into maig_tour_drafts(tour_id,driver_uid,payload)values($1,$2,$3)', [
        p.tour_id,
        p.driver_uid,
        p.payload,
      ]);
      return null;
    }
    if (path === '/rest/v1/maig_tour_published') {
      return (
        await q(
          'insert into maig_tour_published(tour_id,driver_uid,code,payload)values($1,$2,$3,$4) returning tour_id',
          [p.tour_id, p.driver_uid, p.code, p.payload],
        )
      )[0];
    }
    const target = path.split('/').pop();
    assert.ok(['maig_driver', 'maig_join', 'maig_member'].includes(target));
    const params = Object.keys(p);
    assert.ok(params.every((n) => /^[a-z_]+$/.test(n)));
    return (
      await q(
        'select ' + target + '(' + params.map((n, i) => n + '=> $' + (i + 1)).join(',') + ') as value',
        Object.values(p),
      )
    )[0].value;
  });
}
const worker = new Miniflare({
  port: 8789,
  host: '127.0.0.1',
  script: readFileSync(process.env.MAIG_TEST_WORKER, 'utf8'),
  modules: true,
  compatibilityDate: '2025-07-01',
  durableObjects: { LIVE_SESSIONS: { className: 'LiveSession', useSQLite: true } },
  bindings: {
    MAIG_URL: 'https://localtest.supabase.co',
    MAIG_KEY: 'sb_publishable_loopback',
    LOCAL_TEST: 'yes',
  },
  outboundService: async (r) => {
    try {
      return Response.json(
        await api(new URL(r.url).pathname, r.headers.get('authorization'), await r.json()),
      );
    } catch (e) {
      console.error('Worker API', e.message);
      return Response.json({ error: 'denied' }, { status: 403 });
    }
  },
});
await worker.ready;
const server = await preview({
  build: { outDir: process.env.MAIG_TEST_DIST },
  preview: { host: '127.0.0.1', port: 4195, strictPort: true },
});
const origin = 'http://127.0.0.1:4195';
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required'],
});
const errors = [];
async function page(isDriver = false) {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
    ...(isDriver
      ? { permissions: ['geolocation'], geolocation: { latitude: 3.1578, longitude: 101.7119, accuracy: 5 } }
      : {}),
  });
  await ctx.routeWebSocket('**/*', ws => {
    if (new URL(ws.url()).origin === 'ws://127.0.0.1:8789') ws.connectToServer();
    else {errors.push('non-local socket'); ws.close();}
  });
  await ctx.route('**/*', async (route) => {
    const r = route.request(),
      u = new URL(r.url());
    if (u.host === 'localtest.supabase.co') {
      try {
        const result = await api(u.pathname, r.headers().authorization, r.postDataJSON() || {});
        return route.fulfill({ contentType: 'application/json', body: JSON.stringify(result) });
      } catch (e) {
        console.log('DB', e.message);
        return route.fulfill({ status: 403, json: { message: e.message } });
      }
    }
    if (u.pathname === '/api/ask') {
      const out = await onRequestPost({
        request: new Request(r.url(), { method: 'POST', body: r.postData() }),
        env: {
          VITE_MAIG_SUPABASE_URL: 'https://localtest.supabase.co',
          VITE_MAIG_PUBLISHABLE_KEY: 'sb_publishable_loopback',
        },
        verifyFetch: async (url, options) =>
          Response.json(await api(new URL(url).pathname, null, JSON.parse(options.body))),
      });
      assert.equal(out.status, 200);
      return route.fulfill({ status: out.status, json: await out.json() });
    }
    if (/firebase|firestore|elevenlabs|\/api\/speak/.test(r.url())) errors.push('unexpected network request');
    if (u.hostname === '127.0.0.1') return route.continue();
    return route.abort();
  });
  const p = await ctx.newPage();
  p.setDefaultTimeout(9000);
  p.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('Failed to load resource'))
      console.error(m.text().slice(0, 140));
  });
  p.on('pageerror', (e) => {
    errors.push(e.message);
    console.error(e.message);
  });
  p.on('websocket', (w) => w.on('socketerror', (e) => console.error('socket', e)));
  return p;
}
const driver = await page(true),
  one = await page(),
  two = await page();
const click = (p, name) => p.getByRole('button', { name, exact: true }).click();
const fits = async (p) =>
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
try {
  await driver.goto(origin + '/#/operator');
  await driver.getByTestId('driver-login-btn').click();
  await driver.getByTestId('login-email-input').fill(user.email);
  await driver.getByTestId('login-password-input').fill('local-only-pass');
  await driver.getByTestId('login-submit-btn').click();
  await driver.getByTestId('driver-logout-btn').waitFor();
  if (process.env.MAIG_TEST_TONES === 'yes') {
    const {testChester} = await import('./chester.mjs');
    await testChester({driver,one,two,click,fits,db,origin,errors});
  } else await standardChecks();
  async function standardChecks(){
    await driver.getByTestId('btn-save-draft').click();
    await driver.getByText(/saved to secure cloud/).waitFor();
    await driver.getByTestId('btn-publish-tour').click();
    await driver.getByTestId('passenger-qr-image').waitFor();
    await click(driver, 'Done');
    console.log('PASS driver sign-in, save and publish');
    await driver.locator('#passenger-departure summary').click();
    const audio = Buffer.alloc(64044);
    audio.write('RIFF');
    audio.writeUInt32LE(audio.length - 8, 4);
    audio.write('WAVEfmt ', 8);
    audio.writeUInt32LE(16, 16);
    audio.writeUInt16LE(1, 20);
    audio.writeUInt16LE(1, 22);
    audio.writeUInt32LE(16000, 24);
    audio.writeUInt32LE(32000, 28);
    audio.writeUInt16LE(2, 32);
    audio.writeUInt16LE(16, 34);
    audio.write('data', 36);
    audio.writeUInt32LE(audio.length - 44, 40);
    for (let i = 44; i < audio.length; i += 2) audio.writeInt16LE(Math.round(1000 * Math.sin(i / 9)), i);
    await driver
      .locator('#passenger-departure input[type=file]')
      .first()
      .setInputFiles({ name: 'local.wav', mimeType: 'audio/wav', buffer: audio });
    await click(driver, 'Start passenger trip');
    await driver.getByText('Connected to live plan.').waitFor();
    const pixels = await driver.locator('#passenger-departure img').evaluate((img) => {
      const c = document.createElement('canvas');
      c.width = c.height = img.naturalWidth;
      const ctx = c.getContext('2d');
      ctx.drawImage(img, 0, 0);
      return { size: c.width, data: [...ctx.getImageData(0, 0, c.width, c.height).data] };
    });
    const link = jsQR(new Uint8ClampedArray(pixels.data), pixels.size, pixels.size).data;
    assert.equal(link, await driver.getByText('Open passenger invitation').getAttribute('href'));
    await Promise.all([one, two].map((p) => p.goto(link)));
    for (const p of [one, two]) {
      await p.getByTestId('arrival-banner').waitFor();
      await p.locator('.leaflet-container').first().waitFor();
      await fits(p);
    }
    console.log('PASS actual QR pixels, two browser memberships, driver GPS via Durable Object and arrival');
    await click(one, 'Unmute auto narration');
    await one.getByTestId('story-audio-source').getByText('Recorded narration').waitFor();
    console.log('PASS private WAV upload, arrival playback');
    await two.context().setOffline(true);
    await two.getByText(/showing last synced stop/).waitFor();
    await two.context().setOffline(false);
    await two.getByTestId('arrival-banner').waitFor();
    console.log('PASS passenger offline warning and fresh position after reconnect');
    const editor = driver.locator('.day-editor');
    await editor
      .getByRole('button', { name: /^Extend / })
      .first()
      .click();
    const minutes = await editor.locator('output').first().innerText();
    await click(driver, 'Share changes');
    for (const p of [one, two]) await p.locator('.day-weather').getByText(new RegExp(minutes)).waitFor();
    await editor
      .getByRole('button', { name: /^Move .* later$/ })
      .first()
      .click();
    await click(driver, 'Share changes');
    for (const p of [one, two]) await p.locator('.stop-panel h1').getByText('Batu Caves').waitFor();
    await one.getByTestId('recorded-narration-text-only').waitFor();
    await two.reload();
    await two.locator('.stop-panel h1').getByText('Batu Caves').waitFor();
    console.log('PASS duration, reorder, text fallback, reconnect and plan recovery');
    await one.locator('#ask-guide-input').fill('What can I see?');
    await click(one, 'Ask');
    await one.getByTestId('ask-guide-answer').waitFor();
    await click(driver, 'Next stop');
    await two
      .locator('.trip-meta')
      .getByText(/Stop 2 of/)
      .first()
      .waitFor();
    await click(driver, 'End trip');
    for (const p of [one, two]) await p.getByText('Trip complete').waitFor();
    await one.locator('.feedback-card select').first().selectOption('5');
    await one.locator('.feedback-card textarea[maxlength="3000"]').fill('Local regression');
    await click(one, 'Send feedback');
    await one.getByText('Thank you. Your feedback has been recorded.').waitFor();
    await one.reload();
    await one.getByTestId('recorded-feedback-comment').getByText('Local regression').waitFor();
    assert.equal(await two.getByTestId('recorded-feedback-comment').count(), 0);
    console.log('PASS private feedback saved, isolated and restored');
    await driver.goto(origin + '/#/driver');
    await click(driver, 'Settings');
    await driver.getByRole('heading', { name: 'Voice Studio' }).waitFor();
    await driver.getByText(/Paid voice services are paused/).waitFor();
    console.log('PASS Voice Studio renders with paid services off');
    assert.deepEqual(errors, []);
    console.log('PASS typed fallback, next stop, trip closed for both passengers');
  }
} catch (e) {
  for (const p of [driver, one, two]) console.log((await p.locator('body').innerText()).slice(-580));
  throw e;
} finally {
  await browser.close();
  await server.close();
  await worker.dispose();
  await db.close();
}
