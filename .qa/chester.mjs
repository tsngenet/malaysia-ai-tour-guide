import assert from 'node:assert/strict';

import { createHash } from 'node:crypto';
import { tones } from './chester-fixture.mjs';

export async function testChester({ driver, one, two, click, fits, db, origin, errors }) {
  const tracks = tones();
  const arrivals = tracks.filter((t) => t.kind === 'arrival');
  await driver.context().setGeolocation({ latitude: 3.2379, longitude: 101.684, accuracy: 5 });
  await driver.locator('.kl-pack summary').click();
  await driver
    .getByLabel('Choose Chester ZIP')
    .setInputFiles({ name: 'synthetic.zip', mimeType: 'application/zip', buffer: Buffer.from('tones') });
  driver.once('dialog', (d) => d.accept());
  await click(driver, 'Load 10 KL stops');
  await driver.getByText(/10 of 10 attractions matched/).waitFor();
  const attach = driver.getByRole('checkbox', { name: /Attach Chester/ });
  assert.equal(await attach.isChecked(), false);
  await attach.check();
  await click(driver, 'Start passenger trip');
  await driver.getByText('Connected to live plan.').waitFor();
  const link = await driver.getByText('Open passenger invitation').getAttribute('href');
  const trip = (await db.query('select route from maig_trips where ended is null')).rows[0].route;
  assert.equal(trip.stops.length, 10);
  const stored = (await db.query('select filename,audio from maig_clips')).rows;
  assert.equal(stored.length, 13);
  const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
  for (const t of tracks) {
    const stop = trip.stops[arrivals.indexOf(t)];
    const path = stop ? trip.recordedNarration[stop.recordingStopId].yue : trip.announcements[t.name].yue;
    const row = stored.find((r) => '/narration/' + r.filename === path);
    assert.equal(
      digest(Buffer.from(row.audio, 'base64')),
      digest(new Uint8Array(await t.clip.arrayBuffer())),
    );
  }
  await one.addInitScript(() => {
    window.played = [];

    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = async function () {
      await play.call(this);
      window.played.push(this.duration);
    };
  });
  await Promise.all([one, two].map((p) => p.goto(link)));
  await two.getByTestId('recorded-narration-text-only').waitFor();
  assert.equal(await two.getByRole('group', { name: 'Cantonese trip messages' }).count(), 0);
  await one.locator('.lang-select').selectOption('yue');
  await one.getByTestId('arrival-banner').waitFor();
  const play = async (b, t) => {
    const n = await one.evaluate(() => window.played.length);
    await b.click();
    await one.waitForFunction((n) => window.played.length > n, n);
    const duration = await one.evaluate(() => window.played.at(-1));
    assert.ok(Math.abs(duration - (4 + tracks.indexOf(t) / 10)) < 0.025, t.name);
  };
  await play(one.getByRole('button', { name: '開啟自動講解', exact: true }), arrivals[0]);
  await click(one, '關閉自動講解');
  for (const m of tracks.filter((t) => t.kind === 'announcement')) {
    await play(one.getByRole('button', { name: '▶ ' + m.name, exact: true }), m);
  }
  await fits(one);
  for (const t of arrivals.slice(1)) {
    await one.locator('.manual-nav-row button').last().click();
    await play(one.getByRole('button', { name: '播放錄音', exact: true }), t);
  }
  await one.locator('.lang-select').selectOption('ms');
  await one.getByTestId('recorded-narration-text-only').waitFor();
  await click(driver, 'End trip');
  for (const p of [one, two]) await p.getByText('Trip complete').waitFor();
  assert.equal((await db.query('select * from maig_clips')).rows.length, 0);
  assert.deepEqual(errors, []);
  console.log(
    'PASS 13 matched audio hashes, synthetic WAV playback, automatic Batu arrival, three messages, language isolation, two passengers and cleanup',
  );
}
