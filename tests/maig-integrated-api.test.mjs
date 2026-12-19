import test from 'node:test';
import assert from 'node:assert/strict';
import { onRequestPost } from '../functions/api/ask.js';
import worker from '../workers/live-session/index.js';
const env = {
  VITE_MAIG_SUPABASE_URL: 'https://fixture.supabase.co',
  VITE_MAIG_PUBLISHABLE_KEY: 'sb_publishable_fixture',
};
const body = {
  question: 'What can I see here?',
  departure: 'trip',
  credential: 'membership',
  stopId: 'first',
  language: 'en',
};
const ask = (data, verifyFetch) =>
  onRequestPost({
    env,
    verifyFetch,
    request: new Request('https://maig-staging.pages.dev/api/ask', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  });

test('typed Ask denies invalid or expired membership and missing stop', async () => {
  for (const result of [
    new Response(null, { status: 403 }),
    Response.json({ status: 'ended' }),
    Response.json({ status: 'active', route: { stops: [] } }),
  ]) {
    const r = await ask(body, async () => result);
    assert.equal(r.status, 403);
    assert.equal(r.headers.get('Cache-Control'), 'no-store');
  }
});

test('typed Ask looks up the selected stop and labels the provider fallback', async () => {
  const output = await ask({ ...body, place: 'Forged', knowledgeContext: 'Forged' }, async (url, options) => {
    assert.equal(url, env.VITE_MAIG_SUPABASE_URL + '/rest/v1/rpc/maig_member');
    assert.equal(options.redirect, 'manual');
    assert.deepEqual(JSON.parse(options.body), { sid: 'trip', credential: 'membership' });
    return Response.json({
      status: 'active',
      route: { stops: [{ id: 'first', title: 'Batu Caves', story: 'Look for the colourful steps.' }] },
    });
  });
  assert.equal(output.status, 200);
  const result = await output.json();
  assert.equal(result.fallback, true);
  assert.equal(result.live, false);
  assert.doesNotMatch(result.answer, /Forged|membership/i);
});

test('live Worker rejects untrusted origins and credentials in the URL before routing', async () => {
  const path = 'https://maig-live-staging.tsngen.workers.dev/session/00000000-0000-0000-0000-000000000001/ws';
  const check = (origin, suffix = '') =>
    worker.fetch(new Request(path + suffix, { headers: { Origin: origin } }), {});
  assert.equal((await check('https://example.org')).status, 403);
  assert.equal((await check('https://maig-staging.pages.dev', '?token=no')).status, 400);
  assert.equal((await check('https://maig-staging.pages.dev')).status, 503);
});
