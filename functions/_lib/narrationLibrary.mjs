/**
 * Provider-independent, versioned narration library.
 *
 * - generate once and reuse audio (content-addressed cache key);
 * - deduplicates concurrent generation requests for the same key;
 * - works with Cloudflare R2 (env.NARRATION_R2), KV (env.NARRATION_KV) or an
 *   in-memory fallback when the account has no R2 enabled;
 * - batch generation requires explicit authorization to avoid paid runs;
 * - tracks credit balance and usage from the provider responses.
 */
import { elevenLabsOfficialProvider, VoiceProviderError, resolveVoiceIdFromConfig, getVoiceConfig } from './elevenlabsOfficial.mjs';

export class GenerationNotAuthorizedError extends Error {
  constructor() {
    super('Batch generation requires explicit authorization');
    this.code = 'generation-not-authorized';
  }
}

export const NARRATION_CONTENT_TYPE = 'audio/mpeg';
export const DEFAULT_BATCH_LIMIT = 25;

function memoryStore() {
  const data = new Map();
  const store = {
    kind: 'memory',
    async get(key) {
      const value = data.get(key);
      if (!value) return null;
      return {
        key,
        size: value.body.byteLength,
        body: value.body,
        contentType: value.contentType,
        async arrayBuffer() { return value.body.slice().buffer; }
      };
    },
    async put(key, body, options = {}) {
      const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
      data.set(key, { body: bytes, contentType: options.httpMetadata?.contentType || NARRATION_CONTENT_TYPE });
    },
    async delete(key) { data.delete(key); },
    async list({ prefix = '' } = {}) {
      return { objects: [...data.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) };
    }
  };
  return store;
}

function r2Adapter(bucket) {
  return {
    kind: 'r2',
    async get(key) {
      const obj = await bucket.get(key);
      if (!obj) return null;
      const body = new Uint8Array(await obj.arrayBuffer());
      return { key, body, size: body.byteLength, async arrayBuffer() { return body.slice().buffer; } };
    },
    async put(key, body, options = {}) {
      const bytes = body instanceof Uint8Array ? body : new Uint8Array(body);
      await bucket.put(key, bytes, {
        httpMetadata: { contentType: options.httpMetadata?.contentType || NARRATION_CONTENT_TYPE }
      });
    },
    async delete(key) { await bucket.delete(key); },
    async list({ prefix = '' } = {}) {
      const res = await bucket.list({ prefix });
      return { objects: (res?.objects || []).map((o) => ({ key: o.key, size: o.size })) };
    }
  };
}

function kvAdapter(kv) {
  return {
    kind: 'kv',
    async get(key) {
      const buf = await kv.get(key, { type: 'arrayBuffer' });
      if (!buf) return null;
      const body = new Uint8Array(buf);
      return { key, body, size: body.byteLength, async arrayBuffer() { return body.slice().buffer; } };
    },
    async put(key, body) { await kv.put(key, body); },
    async delete(key) { await kv.delete(key); },
    async list({ prefix = '' } = {}) {
      const res = await kv.list({ prefix });
      return { objects: (res?.keys || []).map((k) => ({ key: k.name })) };
    }
  };
}

const sharedMemoryStore = memoryStore();
const inFlight = new Map();
const usageState = {
  generated: 0,
  cacheHits: 0,
  reused: 0,
  charsGenerated: 0,
  creditsLeft: null,
  lastError: null
};

export function resolveNarrationStore(env = {}) {
  if (env.NARRATION_R2) return r2Adapter(env.NARRATION_R2);
  if (env.NARRATION_KV) return kvAdapter(env.NARRATION_KV);
  return sharedMemoryStore;
}

export function narrationVersion(env = {}) {
  return String(env.NARRATION_LIBRARY_VERSION || 'v1').replace(/[^a-zA-Z0-9_.-]/g, '');
}

function sanitizeSegment(value) {
  return String(value || 'default').toLowerCase().replace(/[^a-z0-9_.-]/g, '_').slice(0, 64) || 'default';
}

export async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function narrationKey({ env, text, language = 'en', voiceId, engine = 'el' }) {
  const version = narrationVersion(env);
  const hash = await sha256Hex(`${engine}\n${voiceId}\n${language}\n${text}`);
  return {
    version,
    hash,
    key: `narration/${version}/${sanitizeSegment(language)}/${sanitizeSegment(voiceId)}/${hash}.${sanitizeSegment(engine)}.mp3`,
    metaKey: `narration/${version}/${sanitizeSegment(language)}/${sanitizeSegment(voiceId)}/${hash}.${sanitizeSegment(engine)}.json`
  };
}

async function readMeta(store, metaKey) {
  const obj = await store.get(metaKey);
  if (!obj) return null;
  try {
    return JSON.parse(new TextDecoder().decode(obj.body));
  } catch {
    return null;
  }
}

export function getNarrationUsage() {
  return { ...usageState };
}

export function resetNarrationUsageForTests() {
  usageState.generated = 0;
  usageState.cacheHits = 0;
  usageState.reused = 0;
  usageState.charsGenerated = 0;
  usageState.creditsLeft = null;
  usageState.lastError = null;
  inFlight.clear();
}

/**
 * Returns a cached narration if present. Never calls the provider.
 */
export async function getCachedNarration({ env = {}, text, language = 'en', voiceId = '', engine = '' }) {
  const config = getVoiceConfig(env);
  const resolvedVoice = resolveVoiceIdFromConfig(config, language, voiceId);
  if (!resolvedVoice) return null;
  const chosenEngine = engine || config.engine;
  const store = resolveNarrationStore(env);
  const { key, metaKey } = await narrationKey({ env, text, language, voiceId: resolvedVoice, engine: chosenEngine });
  const [audio, meta] = await Promise.all([store.get(key), readMeta(store, metaKey)]);
  if (!audio) return null;
  usageState.cacheHits += 1;
  return {
    hit: true,
    key,
    meta,
    contentType: NARRATION_CONTENT_TYPE,
    audio: audio.body || new Uint8Array(await audio.arrayBuffer()),
    store: store.kind
  };
}

/**
 * Returns cached audio or generates it exactly once per content-addressed key.
 * `allowGenerate` must be true for on-demand user speech, and callers must not
 * run batch/provider generation in tests or background tasks without approval.
 */
export async function getOrGenerateNarration(
  {
    env = {},
    text,
    language = 'en',
    voiceId = '',
    engine = '',
    allowGenerate = false,
    provider = elevenLabsOfficialProvider,
    fetchImpl = fetch,
    sleep,
    pollIntervalMs,
    maxPolls
  } = {}
) {
  const input = String(text || '').trim();
  if (!input) throw new VoiceProviderError('empty-text', 400);
  const config = getVoiceConfig(env);
  const chosenEngine = engine || config.engine;

  // Try cache first using any configured/default voice.
  const configuredVoice = resolveVoiceIdFromConfig(config, language, voiceId);
  if (configuredVoice) {
    const cached = await getCachedNarration({ env, text: input, language, voiceId: configuredVoice, engine: chosenEngine });
    if (cached) return cached;
  }
  if (!allowGenerate) {
    return { hit: false, miss: true, needsGeneration: true, reason: 'generation-not-authorized' };
  }
  if (!config.apiKey) throw new VoiceProviderError('not-configured', 503);

  const resolvedVoice = configuredVoice || (await provider.resolveVoiceId(env, language, voiceId, { fetchImpl }));
  const store = resolveNarrationStore(env);
  const { key, metaKey, version, hash } = await narrationKey({
    env,
    text: input,
    language,
    voiceId: resolvedVoice,
    engine: chosenEngine
  });
  const existing = await store.get(key);
  if (existing) {
    usageState.cacheHits += 1;
    return {
      hit: true,
      key,
      meta: await readMeta(store, metaKey),
      contentType: NARRATION_CONTENT_TYPE,
      audio: existing.body || new Uint8Array(await existing.arrayBuffer()),
      store: store.kind
    };
  }
  if (inFlight.has(key)) {
    usageState.reused += 1;
    return inFlight.get(key);
  }
  const promise = (async () => {
    const result = await provider.synthesize(env, {
      text: input,
      language,
      voiceId: resolvedVoice,
      engine: chosenEngine,
      fetchImpl,
      sleep,
      pollIntervalMs,
      maxPolls
    });
    await store.put(key, result.audio, { httpMetadata: { contentType: result.contentType || NARRATION_CONTENT_TYPE } });
    const meta = {
      version,
      provider: provider.name,
      language,
      voiceId: resolvedVoice,
      engine: result.engine || chosenEngine,
      textHash: hash,
      chars: input.length,
      bytes: result.audio.byteLength,
      createdAt: new Date().toISOString(),
      taskId: result.taskId || null
    };
    await store.put(metaKey, new TextEncoder().encode(JSON.stringify(meta)), {
      httpMetadata: { contentType: 'application/json' }
    });
    usageState.generated += 1;
    usageState.charsGenerated += input.length;
    if (result.creditsLeft !== null && result.creditsLeft !== undefined) usageState.creditsLeft = result.creditsLeft;
    return { hit: false, key, meta, contentType: result.contentType || NARRATION_CONTENT_TYPE, audio: result.audio, store: store.kind };
  })();
  inFlight.set(key, promise);
  try {
    return await promise;
  } catch (err) {
    usageState.lastError = err instanceof VoiceProviderError ? err.code : 'generation-failed';
    throw err;
  } finally {
    inFlight.delete(key);
  }
}

/**
 * Batch generation interface. Requires `authorized: true` (explicit paid-credit
 * approval) and is bounded so a single call cannot drain credits.
 */
export async function batchGenerateNarrations(items, options = {}) {
  if (options.authorized !== true) throw new GenerationNotAuthorizedError();
  if (!Array.isArray(items) || items.length === 0) throw new VoiceProviderError('empty-batch', 400);
  const limit = Math.min(100, options.limit || DEFAULT_BATCH_LIMIT);
  if (items.length > limit) throw new VoiceProviderError('batch-too-large', 413, { limit });
  const results = [];
  for (const item of items) {
    try {
      const result = await getOrGenerateNarration({
        ...options,
        text: item.text,
        language: item.language || options.language || 'en',
        voiceId: item.voiceId || options.voiceId || '',
        engine: item.engine || options.engine || '',
        allowGenerate: true
      });
      results.push({ ok: true, key: result.key, hit: result.hit, bytes: result.audio.byteLength });
    } catch (err) {
      results.push({ ok: false, error: err?.code || 'generation-failed' });
    }
  }
  return { requested: items.length, completed: results.filter((r) => r.ok).length, results, usage: getNarrationUsage() };
}
