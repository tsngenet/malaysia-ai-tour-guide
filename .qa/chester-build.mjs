import { build } from 'vite';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';
import assert from 'node:assert/strict';
const dir = resolve(process.env.MAIG_TEST_DIST);
assert.ok(dir.startsWith(resolve(tmpdir()) + '/maig-ci-') && dir.endsWith('/tones'));
await build({
  mode: 'staging',
  build: { outDir: dir },
  define: {
    'import.meta.env.VITE_MAIG_SUPABASE_URL': JSON.stringify('https://localtest.supabase.co'),
    'import.meta.env.VITE_MAIG_PUBLISHABLE_KEY': JSON.stringify('sb_publishable_loopback'),
    'import.meta.env.VITE_LIVE_WS_URL': JSON.stringify('http://127.0.0.1:8789'),
  },
  resolve: { alias: [{ find: '../lib/chesterArchive.js', replacement: resolve('.qa/chester-fixture.mjs') }] },
});
