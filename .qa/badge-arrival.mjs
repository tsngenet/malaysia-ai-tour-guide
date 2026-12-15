// Disposable QA probe: passenger-page badge stability under the exact GPS
// jitter sequence proven in tests/journey-arrival.test.mjs. Not part of the
// shipped app; run with PLAYWRIGHT_BROWSERS_PATH=.qa/pw-browsers node .qa/badge-arrival.mjs
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile, statSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const DIST = join(process.cwd(), 'dist');
const PORT = 4173;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer((req, res) => {
  let p = join(DIST, decodeURIComponent(req.url.split('?')[0]));
  if (!existsSync(p) || statSync(p).isDirectory()) p = join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[extname(p)] || 'application/octet-stream' });
  readFile(p, (e, buf) => { if (e) res.end(); else res.end(buf); });
}).listen(PORT);

const M_PER_DEG = 111194.9;
const STOP0 = { lat: 3.1578, lng: 101.7119 }; // stop-1-pickup of MYTG-8812
const at = (m) => ({ latitude: STOP0.lat + m / M_PER_DEG, longitude: STOP0.lng, accuracy: 8 });
// Same sequence the unit test feeds the engine: boundary jitter inside the
// 150 m immediate radius (holds HERE), one genuine exit past radius+25 m
// margin, then a genuine return that must re-register.
const SEQ = [149.9, 150.1, 148.9, 152.1, 149.9, 150.1, 174.9, 149.9, 600, 20];

const browser = await chromium.launch({ executablePath: '.qa/pw-browsers/chromium-1254/chrome-linux64/chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['geolocation'], geolocation: at(SEQ[0]) });
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(e.message));

await page.goto(`http://127.0.0.1:${PORT}/?tour=MYTG-8812`);
await page.getByRole('button', { name: /start live tour/i }).first().click({ timeout: 20000 });
await page.getByRole('button', { name: /allow location & continue/i }).click({ timeout: 20000 });
await page.waitForSelector('text=/YOU ARE HERE|APPROACHING|NEXT STOP|KM|km/i', { timeout: 20000 });

const cdp = await ctx.newCDPSession(page);
const badgeStates = [];
for (const m of SEQ) {
  await cdp.send('Emulation.setGeolocationOverride', { ...at(m) });
  await page.waitForTimeout(450);
  const body = await page.locator('body').innerText();
  const here = /YOU ARE HERE/i.test(body);
  badgeStates.push(`${m}m=${here ? 'HERE' : 'other'}`);
}

console.log('== badge sequence ==');
console.log(badgeStates.join('\n'));
const arrivals = badgeStates.filter((s, i) => s.endsWith('HERE') && (i === 0 || !badgeStates[i - 1].endsWith('HERE'))).length;
console.log(`visible-badge arrivals: ${arrivals} (expected 2: initial jitter arrival + genuine return)`);
console.log(`page errors: ${errs.length}${errs.length ? ': ' + errs[0] : ''}`);
const first7 = badgeStates.slice(0, 7).every((s) => s.endsWith('HERE'));
console.log(`badge stable through 7 jitter samples: ${first7 ? 'YES' : 'NO'}`);
const exitCleared = badgeStates[8].endsWith('other');
console.log(`badge cleared after genuine 600 m exit: ${exitCleared ? 'YES' : 'NO'}`);
const returned = badgeStates[9].endsWith('HERE');
console.log(`badge re-registered after genuine return: ${returned ? 'YES' : 'NO'}`);

const ok = arrivals === 2 && first7 && exitCleared && returned && errs.length === 0;
console.log(`RESULT: ${ok ? 'PASS' : 'FAIL'}`);
await browser.close();
server.close();
process.exit(ok ? 0 : 1);
