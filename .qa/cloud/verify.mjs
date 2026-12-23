import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import assert from 'node:assert/strict';

// Test the staging change before Pages publishes dist. The disposable build
// and the emulated identities never enter the deployment directory.
if (process.env.CF_PAGES_BRANCH !== 'codex/maig-integrated' && !process.argv.includes('--local'))
  process.exit(0);
const env = { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true', LANG: 'C.UTF-8' };
function run(cmd, args, extra = {}) {
  execFileSync(cmd, args, { stdio: 'inherit', env: { ...env, ...extra }, timeout: 180000 });
}
const dir = mkdtempSync(join(tmpdir(), 'maig-ci-'));
try {
  run(process.execPath, [
    '--test',
    '--test-reporter=spec',
    ...readdirSync('tests')
      .filter((f) => f.endsWith('.test.mjs'))
      .map((f) => 'tests/' + f),
  ]);
  run('npm', ['test']);
  assert.ok(readdirSync('dist/assets').some((p) => p.startsWith('VoiceStudio-')));
  // Supabase JS checks this exact prefix in its fetch helper. Exempt only the
  // literal comparison. Never print bundle contents in a failed assertion.
  const unsafeBundle = (js) =>
    /localtest\.supabase\.co|__recordedFixture|firestore\.googleapis\.com|sb_secret_|sb_publishable_loopback/.test(
      js.replace(/\.startsWith\((["'])sb_secret_\1\)/g, ''),
    );
  for (const quote of ['"', "'"]) {
    const comparison = 'key.startsWith(' + quote + 'sb_secret_' + quote + ')';
    assert.equal(unsafeBundle(comparison), false);
    assert.equal(unsafeBundle(comparison.replace('sb_secret_', 'sb_secret_example')), true);
    assert.equal(unsafeBundle(comparison + ';const other="sb_secret_example"'), true);
  }
  for (const marker of ['localtest.supabase.co', '__recordedFixture', 'firestore.googleapis.com', 'sb_publishable_loopback', 'sb_secret_']) {
    assert.equal(unsafeBundle(marker), true);
  }
  const inspect = () => {
    for (const name of readdirSync('dist/assets').filter((n) => n.endsWith('.js'))) {
      const js = readFileSync('dist/assets/' + name, 'utf8');
      assert.equal(unsafeBundle(js), false, 'Forbidden fixture or key in ' + name);
    }
  };
  inspect();
  if (!process.argv.includes('--local'))
    run('npm', ['ci', '--prefix', '.qa/cloud', '--ignore-scripts', '--no-fund', '--no-audit']);
  const chromium = (await import('@sparticuz/chromium')).default;
  const CHROME_PATH = await chromium.executablePath();
  run(process.execPath, ['.qa/recorded-passenger-arrival.mjs'], { CHROME_PATH });
  const MAIG_TEST_DIST = join(dir, 'app'),
    MAIG_TEST_WORKER = join(dir, 'worker.js');
  run(resolve('node_modules/.bin/esbuild'), [
    'workers/live-session/index.js',
    '--bundle',
    '--format=esm',
    '--outfile=' + MAIG_TEST_WORKER,
  ]);
  run(
    process.execPath,
    ['node_modules/vite/bin/vite.js', 'build', '--mode', 'staging', '--outDir', MAIG_TEST_DIST],
    {
      VITE_MAIG_SUPABASE_URL: 'https://localtest.supabase.co',
      VITE_MAIG_PUBLISHABLE_KEY: 'sb_publishable_loopback',
      VITE_LIVE_WS_URL: 'http://127.0.0.1:8789',
    },
  );
  run(process.execPath, ['.qa/local-integrated.mjs'], {
    CHROME_PATH,
    MAIG_TEST_DIST,
    MAIG_TEST_WORKER,
    MINIFLARE_MODULE: createRequire(import.meta.url).resolve('miniflare'),
  });
  const tones = join(dir,'tones');
  run(process.execPath, ['.qa/chester-build.mjs'], { MAIG_TEST_DIST: tones });
  run(process.execPath, ['.qa/local-integrated.mjs'], {
    CHROME_PATH, MAIG_TEST_WORKER, MAIG_TEST_DIST: tones, MAIG_TEST_TONES: 'yes',
    MINIFLARE_MODULE: createRequire(import.meta.url).resolve('miniflare'),
  });
  inspect();
  console.log(
    'PASS MAIG Pages build checks. Live Supabase, provider and physical phone acceptance are separate.',
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
