// Loopback only. Actual /passenger.html QR route + real Chromium media;
// Supabase transport/identity and typed AI replies are disposable mocks.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { chromium, devices } from 'playwright';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { recordedDepartureFields } from '../src/lib/recordedNarration.js';

const fixture = fileURLToPath(new URL('./fixtures/recorded-session.js', import.meta.url));
const audioPath = '/narration/qa-stop-a-yue.wav';
function tone() {
  const rate = 16_000, samples = rate * 2, bytes = Buffer.alloc(44 + samples * 2);
  bytes.write('RIFF'); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
  bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36); bytes.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) bytes.writeInt16LE(Math.round(1200 * Math.sin(i * Math.PI * 2 * 440 / rate)), 44 + i * 2);
  return bytes;
}
const media = tone();
const aliases = ['backend','liveVehicle'].map((name) => ({ find: './lib/' + name+'.js', replacement: fixture }));
const server = await createServer({
  configFile: false, mode: 'test',
  resolve: { alias: aliases },
  optimizeDeps: { noDiscovery: true, include: ['react', 'react-dom/client', 'leaflet'] },
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{ name: 'qa-recorded-audio-loopback',
    configureServer(vite) {
      vite.middlewares.use((req, res, next) => {
        if (req.url === audioPath) {
          res.writeHead(200, { 'Content-Type': 'audio/wav', 'Content-Length': media.length, 'Cache-Control': 'no-store' });
          return res.end(media);
        }
        if (req.url === '/api/ask' && req.method === 'POST') {
          req.resume();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ answer: 'QA typed reply', source: 'ai' }));
        }
        next();
      });
    } }]
});
await server.listen();
const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
const join = origin + '/passenger.html#join/qa-invite';
// Build a QR matrix and decode the actual pixels, as the scanner would.
const qr = QRCode.create(join, { errorCorrectionLevel: 'M' }).modules;
const factor = 6, side = (qr.size + 8) * factor;
const pixels = new Uint8ClampedArray(side * side * 4).fill(255);
for (let row = 0; row < qr.size; row++) for (let col = 0; col < qr.size; col++) {
  if (!qr.get(row, col)) continue;
  for (let y = 0; y < factor; y++) for (let x = 0; x < factor; x++) {
    const i = (((row + 4) * factor + y) * side + (col + 4) * factor + x) * 4;
    pixels[i] = pixels[i + 1] = pixels[i + 2] = 0;
  }
}
const decoded = jsQR(pixels, side, side)?.data;
assert.equal(decoded, join);

const A = { id: 'stop-1', recordingStopId: 'qa-stable-a', title: 'QA stop A', titleAlt: 'A', story: 'Stop A text story', coordinates: { lat: 3.1500, lng: 101.7000 } };
const B = { id: 'stop-2', recordingStopId: 'qa-stable-b', title: 'QA stop B', story: 'Stop B text story', coordinates: { lat: 3.1800, lng: 101.7000 } };
const explicit = { narrationMode: 'recorded-only', recordedNarration: { [A.recordingStopId]: { yue: audioPath } } };
const route = (stops) => ({ title: 'QA recorded departure', stops, ...recordedDepartureFields(explicit, stops) });
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
    args: ['--no-sandbox', '--autoplay-policy=no-user-gesture-required']
  });
  async function scenario(stops, { block = false } = {}) {
    const ctx = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
    const requests = [], errors = [];
    await ctx.route('**/*', (r) => {
      const url = r.request().url();
      if (new URL(url).hostname === 'tile.openstreetmap.org') {
        if (new URL(url).searchParams.has('fail')) return r.abort();
        return r.fulfill({contentType:'image/svg+xml', body:'<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"/>'});
      }
      if (!url.startsWith(origin + '/')) return r.abort();
      requests.push({ path: new URL(url).pathname, method: r.request().method() });
      if (new URL(url).pathname === '/api/speak') return r.abort();
      return r.continue();
    });
    await ctx.addInitScript(({ r, block }) => {
      window.__recordedFixture = { route: r, reads: [], writes: [], watch: [], played: [], audio: [], gpsDenied: 0, synthSpoken: 0, rejected: 0 };
      const t = window.__recordedFixture;
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: {
        watchPosition(_, deny) { t.gpsDenied++; queueMicrotask(() => deny({ code: 1 })); return 7; },
        clearWatch() {}
      } });
      if (window.speechSynthesis) window.speechSynthesis.speak = () => { t.synthSpoken++; };
      const RealAudio = window.Audio;
      window.Audio = function Audio(src) {
        const audio = new RealAudio(src);
        t.audio.push(audio);
        audio.addEventListener('playing', () => t.played.push(new URL(audio.currentSrc).pathname));
        if (block && t.audio.length === 1) {
          const originalPlay = audio.play.bind(audio);
          audio.play = () => {
            if (t.rejected++ === 0) return Promise.reject(new DOMException('QA policy block', 'NotAllowedError'));
            return originalPlay();
          };
        }
        return audio;
      };
    }, { r: route(stops), block });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(decoded);
    await page.waitForURL(/passenger\.html#trip\/qa-departure\/qa-passenger$/, { timeout: 10_000 });
    await page.locator('.stop-panel h1').getByText(stops[0].title).waitFor();
    await page.waitForFunction(() => window.__recordedFixture.watch.includes('qa-departure'));
    assert.deepEqual(await page.evaluate(() => window.__recordedFixture.writes), ['joined']);
    await page.getByRole('button', { name: 'Show my location & distance' }).click();
    await page.waitForFunction(() => window.__recordedFixture.gpsDenied === 1);
    await page.getByRole('button', { name: 'Unmute auto narration' }).click();
    await page.getByRole('combobox', { name: 'Language' }).selectOption('yue');
    const driver = async (point) => {
      await page.evaluate((coordinates) => window.dispatchEvent(new CustomEvent('qa-driver-position', { detail: {
        ...coordinates, updatedAtMs: Date.now(), heading: 0, accuracy: 8, speed: 3, driver: 'qa-driver'
      } })), point);
    };
    const expectPlay = async (n) => {
      await page.waitForFunction((count) => window.__recordedFixture.played.length === count &&
        window.__recordedFixture.audio.some((a) => a.currentTime > 0.08), n);
      assert.deepEqual(await page.evaluate(() => window.__recordedFixture.played), Array(n).fill(audioPath));
    };
    const assertQuiet = async () => {
      assert.equal(requests.filter((r) => r.path === '/api/speak').length, 0);
      assert.equal(await page.evaluate(() => window.__recordedFixture.synthSpoken), 0);
      assert.deepEqual(errors, []);
    };
    return { ctx, page, driver, expectPlay, assertQuiet, requests };
  }
  const s = await scenario([A, B]);
  // Reproduce partial tile loss in the real mobile Leaflet map, using only synthetic images.
  const notice = s.page.getByTestId('passenger-map-offline-notice');
  await s.page.waitForFunction(() => document.querySelectorAll('img.leaflet-tile-loaded').length >= 3);
  const changeTile = (index, query) => s.page.evaluate(async ({index,query}) => {
    const tiles = window.__recordedFixture.tiles ||= [...document.querySelectorAll('img.leaflet-tile-loaded')];
    const tile = tiles[index];
    if (!tile.isConnected) throw Error('Map changed during tile test');
    const event = await new Promise(resolve => {
      tile.onload = tile.onerror = e => resolve(e.type);
      tile.src = tile.src.split('?')[0] + '?' + query;
    });
    await new Promise(resolve => requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    return event;
  }, {index,query});
  assert.equal(await changeTile(0,'fail=first'), 'error');
  await notice.waitFor({timeout:4000});
  assert.equal(await changeTile(1,'ok'), 'load');
  assert.ok(await notice.isVisible(), 'a healthy tile cannot conceal the missing tile');
  assert.equal(await changeTile(2,'fail=second'), 'error');
  assert.equal(await changeTile(0,'recovered'), 'load');
  assert.ok(await notice.isVisible(), 'the second tile is still missing');
  assert.equal(await changeTile(2,'recovered'), 'load');
  await notice.waitFor({state:'hidden',timeout:4000});
  console.log('PASS: mobile map notice tracks two failed tiles until both recover');
  await s.driver(A.coordinates);
  await s.page.getByTestId('arrival-banner').getByText(/QA stop A/).waitFor();
  await s.expectPlay(1);
  await s.driver({ ...A.coordinates, lat: A.coordinates.lat + 0.00003 });
  await s.driver(B.coordinates);
  await s.page.locator('.stop-panel h1').getByText(B.title).waitFor();
  await s.driver(B.coordinates);
  await s.page.getByTestId('arrival-banner').getByText(/QA stop B/).waitFor();
  await s.page.getByTestId('recorded-narration-text-only').waitFor();
  assert.equal(await s.page.locator('.stop-story').textContent(), 'Stop B text story');
  assert.equal(await s.page.evaluate(() => window.__recordedFixture.played.length), 1);
  await s.page.getByRole('combobox', { name: 'Language' }).selectOption('en');
  await s.page.locator('#ask-guide-input').fill('What can I see?');
  await s.page.getByRole('button', { name: 'Ask', exact: true }).click();
  await s.page.getByTestId('ask-guide-answer').getByText('QA typed reply').waitFor();
  await s.assertQuiet(); await s.ctx.close();

  const blocked = await scenario([A, B], { block: true });
  await blocked.driver(A.coordinates);
  const recovery = blocked.page.getByTestId('arrival-play-recovery');
  await recovery.waitFor();
  assert.equal(await blocked.page.evaluate(() => window.__recordedFixture.played.length), 0);
  await recovery.click();
  await blocked.expectPlay(1);
  await recovery.waitFor({ state: 'hidden' });
  await blocked.page.getByRole('combobox', { name: 'Language' }).selectOption('en');
  await blocked.page.getByTestId('recorded-narration-text-only').waitFor();
  assert.equal(await blocked.page.evaluate(() => window.__recordedFixture.audio[0].paused), true);
  await blocked.assertQuiet(); await blocked.ctx.close();

  const reordered = await scenario([B, A]);
  await reordered.driver(B.coordinates);
  await reordered.page.getByTestId('arrival-banner').getByText(/QA stop B/).waitFor();
  await reordered.page.getByTestId('recorded-narration-text-only').waitFor();
  assert.equal(reordered.requests.filter((r) => r.path === audioPath).length, 0);
  await reordered.driver(A.coordinates);
  await reordered.page.locator('.stop-panel h1').getByText(A.title).waitFor();
  await reordered.driver(A.coordinates);
  await reordered.expectPlay(1);
  await reordered.assertQuiet(); await reordered.ctx.close();

  console.log('PASS: decoded QR and opened real passenger entry; fixture member joined with passenger GPS denied');
  console.log('PASS: driver-only arrival played the actual QA media once; second stop stayed text and typed Ask remained available');
  console.log('PASS: blocked attempt showed the recovery button, real click played media, language change stopped playback');
  console.log('PASS: reordered stops used only their exact clip identity; no provider or browser synthetic speech');
  console.log('NOT RUN: live Supabase/Cloudflare, physical Android, human recordings or actual device autoplay policy');
} finally {
  await browser?.close();
  await server.close();
}
