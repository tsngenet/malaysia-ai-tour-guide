// Load the built app before going offline. Only then open the private ZIP.
// No sign-in, no Worker, no trip upload, and no browser persistence.
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { chromium } from 'playwright';
const path = process.env.MAIG_CHESTER_ZIP;
assert.ok(path);
const server = await preview({ preview: { host: '127.0.0.1', port: 4196, strictPort: true } });
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox', '--disable-background-networking'],
});
try {
  const ctx = await browser.newContext({
    viewport: { width: 360, height: 800 },
    isMobile: true,
    hasTouch: true,
    serviceWorkers: 'block',
  });
  const origin = 'http://127.0.0.1:4196';
  let offline = false;
  await ctx.route('**/*', (r) =>
    !offline &&
    r
      .request()
      .url()
      .startsWith(origin + '/') &&
    r.request().method() === 'GET'
      ? r.continue()
      : r.abort(),
  );
  await ctx.routeWebSocket('**/*', (ws) => ws.close());
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  page.on('pageerror', (e) => console.log(e.message));
  await page.goto(origin + '/#/operator/chester');
  const input = page.getByLabel('Choose Chester ZIP');
  await input.waitFor();
  await ctx.setOffline(true);
  offline = true;
  assert.equal(await page.evaluate(() => navigator.onLine), false);
  await input.setInputFiles({ name: 'bad.zip', mimeType: 'application/zip', buffer: Buffer.alloc(1024) });
  await page.locator('.kl-pack [role=alert]').waitFor();
  await input.setInputFiles(path);
  const select = page.getByLabel('Preview recording');
  await select.waitFor();
  assert.equal(await select.locator('option').count(), 13);
  for (let i = 0; i < 13; i++) {
    const old = i ? await page.locator('.kl-pack audio').getAttribute('src') : null;
    await select.selectOption(String(i));
    await page.waitForFunction((prev) => document.querySelector('.kl-pack audio')?.src !== prev, old);
    const duration = await page.locator('.kl-pack audio').evaluate(async (a) => {
      await a.play();
      a.pause();
      return a.duration;
    });
    assert.ok(duration > 3 && duration < 14);
  }
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Load 10 KL stops' }).click();
  await page.getByText(/10 of 10 attractions matched/).waitFor();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  await page.getByRole('button', { name: 'Remove audio' }).click();
  assert.equal(await page.locator('.kl-pack audio').count(), 0);
  console.log(
    'PASS offline, no network. Original ZIP, 13 MP3 plays, 10 stops, 360 px, removal and bad ZIP rejection.',
  );
} finally {
  await browser.close();
  await server.close();
}
