import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getVoiceConfig,
  checkVoiceAccount,
  listVoices,
  synthesizeSpeech,
  VoiceProviderError
} from '../functions/_lib/elevenlabsOfficial.mjs';
import {
  batchGenerateNarrations,
  GenerationNotAuthorizedError,
  getCachedNarration,
  getNarrationUsage,
  getOrGenerateNarration,
  narrationKey,
  resetNarrationUsageForTests,
  resolveNarrationStore
} from '../functions/_lib/narrationLibrary.mjs';
import { onRequestPost as speakPost } from '../functions/api/speak.js';
import { onRequestGet as voiceStatusGet } from '../functions/api/voice-status.js';

const ENV = {
  PAID_VOICE_ENABLED: 'true',
  ELEVENLABSOFFICIAL_BASE_URL: 'https://voice.example.test',
  ELEVENLABSOFFICIAL_API_KEY: 'secret-key-do-not-leak',
  ELEVENLABSOFFICIAL_VOICE_ID: 'voice-en-1'
};

const AUDIO_BYTES = new Uint8Array([0x49, 0x44, 0x33, 1, 2, 3]);

function fakeFetch(handler) {
  const calls = [];
  const impl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  impl.calls = calls;
  return impl;
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function r2Binding() {
  const objects = new Map();
  return {
    objects,
    async get(key) {
      const o = objects.get(key);
      if (!o) return null;
      return { async arrayBuffer() { return o.body.slice().buffer; }, size: o.body.byteLength };
    },
    async put(key, body) { objects.set(key, { body: body instanceof Uint8Array ? body : new Uint8Array(body) }); },
    async delete(key) { objects.delete(key); },
    async list({ prefix = '' } = {}) { return { objects: [...objects.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }; }
  };
}

test('voice config uses ELEVENLABSOFFICIAL env names and default base URL', () => {
  const config = getVoiceConfig({ ELEVENLABSOFFICIAL_API_KEY: 'k' });
  assert.equal(config.baseUrl, 'https://elevenlabsofficial.com');
  assert.equal(config.apiKey, 'k');
  assert.equal(getVoiceConfig({}).apiKey, '');
});

test('safe connection check calls GET /v1/me and never exposes the key', async () => {
  const fetchImpl = fakeFetch((url, init) => {
    assert.equal(url, 'https://voice.example.test/v1/me');
    assert.equal(init.headers.Authorization, 'Bearer secret-key-do-not-leak');
    return jsonResponse({ username: 'maig', plan: 'creator', credits: 4200, engines: [{ engine: 'el', name: 'Eleven', unlocked: true }] });
  });
  const status = await checkVoiceAccount(ENV, { fetchImpl });
  assert.equal(status.configured, true);
  assert.equal(status.ok, true);
  assert.equal(status.account.credits, 4200);
  assert.ok(!JSON.stringify(status).includes('secret-key-do-not-leak'));
  const unconfigured = await checkVoiceAccount({}, { fetchImpl });
  assert.equal(unconfigured.configured, false);
  assert.equal(unconfigured.ok, false);
});

test('voice status endpoint returns safe status without key', async () => {
  const fetchImpl = fakeFetch(() => jsonResponse({ username: 'maig', credits: 10 }));
  const res = await voiceStatusGet({ env: ENV, fetch: fetchImpl });
  const body = await res.json();
  assert.equal(body.configured, true);
  assert.equal(body.provider, 'elevenlabsofficial');
  assert.ok(!JSON.stringify(body).includes('secret-key-do-not-leak'));
});

test('listVoices maps /v1/library catalogue', async () => {
  const fetchImpl = fakeFetch((url) => {
    assert.match(url, /\/v1\/library\?/);
    return jsonResponse({ page: 1, pages: 2, total: 1, voices: [{ voice_id: 'v1', name: 'Aisyah', engine: 'el', tags: ['ms'] }] });
  });
  const catalogue = await listVoices(ENV, { lang: 'ms', fetchImpl });
  assert.deepEqual(catalogue.voices[0], { voiceId: 'v1', name: 'Aisyah', engine: 'el', tags: ['ms'], previewUrl: null });
});

test('synthesizeSpeech posts /v1/tts, polls task result and downloads audio', async () => {
  const fetchImpl = fakeFetch((url) => {
    if (url.endsWith('/v1/tts')) {
      return jsonResponse({ queued: true, task_id: 'task-1' });
    }
    if (url.includes('/v1/tts/result/task-1')) {
      return jsonResponse({ status: 'completed', audio_url: '/audio/task-1.mp3', credits_left: 99 });
    }
    if (url.endsWith('/audio/task-1.mp3')) {
      return new Response(AUDIO_BYTES, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    }
    throw new Error(`unexpected ${url}`);
  });
  const result = await synthesizeSpeech(ENV, { text: 'Hello Melaka', language: 'en', fetchImpl, sleep: async () => {} });
  assert.equal(result.audio.byteLength, AUDIO_BYTES.byteLength);
  assert.equal(result.creditsLeft, 99);
  assert.equal(result.voiceId, 'voice-en-1');
  const ttsCall = fetchImpl.calls.find((c) => c.url.endsWith('/v1/tts'));
  assert.equal(JSON.parse(ttsCall.init.body).input, 'Hello Melaka');
  assert.equal(JSON.parse(ttsCall.init.body).voice_id, 'voice-en-1');
});

test('narration library generates once, caches in R2 adapter, and deduplicates concurrent requests', async () => {
  resetNarrationUsageForTests();
  const bucket = r2Binding();
  const env = { ...ENV, NARRATION_R2: bucket, NARRATION_LIBRARY_VERSION: 'v2' };
  let providerCalls = 0;
  const provider = {
    name: 'fake-provider',
    async synthesize() {
      providerCalls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { audio: AUDIO_BYTES, contentType: 'audio/mpeg', creditsLeft: 50, engine: 'el' };
    }
  };
  assert.equal(resolveNarrationStore(env).kind, 'r2');
  const params = { env, text: 'Melaka history', language: 'en', voiceId: 'voice-en-1', allowGenerate: true, provider };
  const [a, b] = await Promise.all([getOrGenerateNarration(params), getOrGenerateNarration(params)]);
  assert.equal(providerCalls, 1);
  assert.equal(a.key, b.key);
  assert.equal(a.audio.byteLength, AUDIO_BYTES.byteLength);
  const keyParts = await narrationKey({ env, text: 'Melaka history', language: 'en', voiceId: 'voice-en-1', engine: 'el' });
  assert.ok(keyParts.key.startsWith('narration/v2/en/voice-en-1/'));
  assert.ok([...bucket.objects.keys()].some((k) => k === keyParts.key));
  assert.ok([...bucket.objects.keys()].some((k) => k === keyParts.metaKey));
  const cached = await getOrGenerateNarration({ ...params, provider });
  assert.equal(cached.hit, true);
  assert.equal(providerCalls, 1);
  assert.equal(getNarrationUsage().generated, 1);
  assert.equal(getNarrationUsage().creditsLeft, 50);
});

test('cached narration is available without provider key; uncached is not generated without authorization', async () => {
  resetNarrationUsageForTests();
  const bucket = r2Binding();
  const env = { ...ENV, NARRATION_R2: bucket };
  const provider = { name: 'fake', synthesize: async () => ({ audio: AUDIO_BYTES, creditsLeft: 1 }) };
  await getOrGenerateNarration({ env, text: 'Reuse me', language: 'en', voiceId: 'voice-en-1', allowGenerate: true, provider });
  const offlineEnv = { NARRATION_R2: bucket, ELEVENLABSOFFICIAL_VOICE_ID: 'voice-en-1' };
  const hit = await getCachedNarration({ env: offlineEnv, text: 'Reuse me', language: 'en' });
  assert.ok(hit && hit.hit === true);
  assert.equal(hit.audio.byteLength, AUDIO_BYTES.byteLength);
  const denied = await getOrGenerateNarration({ env, text: 'Not generated', language: 'en', voiceId: 'voice-en-1', allowGenerate: false, provider });
  assert.equal(denied.needsGeneration, true);
});

test('batch generation requires explicit authorization and is bounded', async () => {
  resetNarrationUsageForTests();
  const env = { ...ENV, NARRATION_R2: r2Binding() };
  const provider = { name: 'fake', synthesize: async () => ({ audio: AUDIO_BYTES, creditsLeft: 1 }) };
  await assert.rejects(() => batchGenerateNarrations([{ text: 'a' }], { env, provider }), GenerationNotAuthorizedError);
  const res = await batchGenerateNarrations([{ text: 'a', language: 'en' }], { env, provider, authorized: true, voiceId: 'voice-en-1' });
  assert.equal(res.completed, 1);
  await assert.rejects(() => batchGenerateNarrations([{ text: 'a' }], { env, provider, authorized: true, limit: 0.5 }), () => true);
});

test('speak endpoint returns audio with cache headers and 503 when unconfigured', async () => {
  resetNarrationUsageForTests();
  const bucket = r2Binding();
  const env = { ...ENV, NARRATION_R2: bucket };
  let providerCalls = 0;
  const fetchImpl = fakeFetch((url) => {
    providerCalls += 1;
    if (url.endsWith('/v1/tts')) return jsonResponse({ direct_url: 'https://voice.example.test/a.mp3', credits_left: 3 });
    if (url.endsWith('/a.mp3')) return new Response(AUDIO_BYTES, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } });
    throw new Error(url);
  });
  const request = () => new Request('https://maig.test/api/speak', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.1' },
    body: JSON.stringify({ text: 'Selamat datang', language: 'ms' })
  });
  const first = await speakPost({ request: request(), env, fetch: fetchImpl });
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('Content-Type'), 'audio/mpeg');
  assert.equal(first.headers.get('X-Narration-Cache'), 'miss');
  assert.equal((await first.arrayBuffer()).byteLength, AUDIO_BYTES.byteLength);
  const callsAfterFirst = providerCalls;
  const second = await speakPost({ request: request(), env, fetch: fetchImpl });
  assert.equal(second.status, 200);
  assert.equal(second.headers.get('X-Narration-Cache'), 'hit');
  assert.equal(providerCalls, callsAfterFirst);
  const unconfigured = await speakPost({ request: request(), env: {}, fetch: fetchImpl });
  assert.equal(unconfigured.status, 503);
  assert.equal((await unconfigured.json()).provider, 'browser');
});

test('paid voice fails closed before contacting provider even with credentials', async () => {
  for (const flag of [undefined, 'false', '1', 'TRUE']) {
    const provider = fakeFetch(() => { throw new Error('Unexpected upstream voice call'); });
    const res = await speakPost({
      request: new Request('https://maig.test/api/speak', { method: 'POST', body: JSON.stringify({ text: 'Test only' }) }),
      env: { ...ENV, PAID_VOICE_ENABLED: flag }, fetch: provider
    });
    assert.equal(res.status, 503);
    assert.equal((await res.json()).reason, 'paid_voice_disabled');
    assert.equal(provider.calls.length, 0);
  }
});
