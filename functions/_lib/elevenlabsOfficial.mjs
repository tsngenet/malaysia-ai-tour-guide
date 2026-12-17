/**
 * Server-only ElevenLabsOfficial client (https://elevenlabsofficial.com).
 *
 * Follows /v1/openapi.json:
 *   GET  /v1/me                       account, credits, engines
 *   GET  /v1/library                  voice catalogue (q, lang, gender, page, per)
 *   GET  /v1/voices                   own voices
 *   POST /v1/tts                      { input, voice_id, engine, async, ... }
 *   GET  /v1/tts/result/{task_id}     { status, audio_url, credits_left, error }
 *
 * Credentials come only from server environment:
 *   ELEVENLABSOFFICIAL_BASE_URL, ELEVENLABSOFFICIAL_API_KEY
 * The API key is never included in errors, responses or logs.
 */

export const DEFAULT_VOICE_BASE_URL = 'https://elevenlabsofficial.com';
export const DEFAULT_VOICE_ENGINE = 'el';

export class VoiceProviderError extends Error {
  constructor(code, status = 502, details = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function getVoiceConfig(env = {}) {
  const baseUrl = String(env.ELEVENLABSOFFICIAL_BASE_URL || DEFAULT_VOICE_BASE_URL).replace(/\/+$/, '');
  const apiKey = env.ELEVENLABSOFFICIAL_API_KEY || env.ELEVENLABS_API_KEY || '';
  let languageVoices = {};
  if (env.ELEVENLABSOFFICIAL_VOICE_MAP) {
    try {
      const parsed = JSON.parse(env.ELEVENLABSOFFICIAL_VOICE_MAP);
      if (parsed && typeof parsed === 'object') languageVoices = parsed;
    } catch {
      // ignore invalid map; per-language env vars still work
    }
  }
  return {
    baseUrl,
    apiKey,
    defaultVoiceId: env.ELEVENLABSOFFICIAL_VOICE_ID || '',
    engine: env.ELEVENLABSOFFICIAL_ENGINE || DEFAULT_VOICE_ENGINE,
    languageVoices
  };
}

export function resolveVoiceIdFromConfig(config, language = 'en', explicitVoiceId = '') {
  if (explicitVoiceId) return explicitVoiceId;
  const lang = String(language || 'en').toLowerCase();
  if (config.languageVoices?.[lang]) return config.languageVoices[lang];
  const envName = `ELEVENLABSOFFICIAL_VOICE_ID_${lang.toUpperCase().replace(/[^A-Z0-9]/g, '_')}`;
  if (config.languageVoices?.__env?.[envName]) return config.languageVoices.__env[envName];
  return config.defaultVoiceId || '';
}

function buildUrl(config, path, query) {
  const url = new URL(`${config.baseUrl}${path.startsWith('/') ? path : `/${path}`}`);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
    }
  }
  return url.toString();
}

async function providerJson(config, path, { method = 'GET', body, query, fetchImpl = fetch, timeoutMs = 12000 } = {}) {
  if (!config.apiKey) throw new VoiceProviderError('not-configured', 503);
  const url = buildUrl(config, path, query);
  let resp;
  try {
    resp = await fetchImpl(url, {
      method,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {})
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (err) {
    throw new VoiceProviderError(err?.name === 'TimeoutError' ? 'provider-timeout' : 'provider-unreachable', 503);
  }
  let data = null;
  try {
    data = await resp.json();
  } catch {
    data = null;
  }
  if (!resp.ok) {
    const code =
      resp.status === 401 ? 'unauthorized'
      : resp.status === 402 ? 'insufficient-credits'
      : resp.status === 403 ? 'plan-locked'
      : resp.status === 404 ? 'not-found'
      : resp.status === 429 ? 'rate-limited'
      : 'provider-error';
    throw new VoiceProviderError(code, resp.status === 429 ? 429 : 503, {
      upstreamStatus: resp.status,
      upstreamMessage: typeof data?.error === 'string' ? data.error.slice(0, 200) : undefined
    });
  }
  return data;
}

export async function checkVoiceAccount(env, { fetchImpl = fetch } = {}) {
  const config = getVoiceConfig(env);
  if (!config.apiKey) {
    return {
      configured: false,
      ok: false,
      provider: 'elevenlabsofficial',
      baseUrl: config.baseUrl,
      reason: 'missing-api-key',
      cacheStore: env.NARRATION_R2 ? 'r2' : env.NARRATION_KV ? 'kv' : 'memory'
    };
  }
  try {
    const me = await providerJson(config, '/v1/me', { fetchImpl, timeoutMs: 8000 });
    return {
      configured: true,
      ok: true,
      provider: 'elevenlabsofficial',
      baseUrl: config.baseUrl,
      account: {
        username: me?.username ?? null,
        plan: me?.plan ?? null,
        credits: me?.credits ?? null,
        charsPerGeneration: me?.chars_per_generation ?? null,
        concurrentJobs: me?.concurrent_jobs ?? null,
        engines: Array.isArray(me?.engines)
          ? me.engines.map((e) => ({ engine: e.engine, name: e.name, unlocked: e.unlocked === true }))
          : []
      },
      cacheStore: env.NARRATION_R2 ? 'r2' : env.NARRATION_KV ? 'kv' : 'memory'
    };
  } catch (err) {
    return {
      configured: true,
      ok: false,
      provider: 'elevenlabsofficial',
      baseUrl: config.baseUrl,
      reason: err instanceof VoiceProviderError ? err.code : 'provider-unreachable',
      cacheStore: env.NARRATION_R2 ? 'r2' : env.NARRATION_KV ? 'kv' : 'memory'
    };
  }
}

const voiceCache = new Map();
const VOICE_CACHE_TTL_MS = 5 * 60 * 1000;

export async function listVoices(env, { q, lang, gender, page = 1, per = 50, fetchImpl = fetch } = {}) {
  const config = getVoiceConfig(env);
  const cacheKey = JSON.stringify([config.baseUrl, q || '', lang || '', gender || '', page, per]);
  const cached = voiceCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const data = await providerJson(config, '/v1/library', {
    query: { q, lang, gender, page, per: Math.min(100, Math.max(1, per)) },
    fetchImpl
  });
  const value = {
    page: data?.page ?? page,
    pages: data?.pages ?? 1,
    total: data?.total ?? 0,
    voices: Array.isArray(data?.voices)
      ? data.voices.map((v) => ({
          voiceId: v.voice_id,
          name: v.name,
          engine: v.engine,
          tags: Array.isArray(v.tags) ? v.tags : [],
          previewUrl: v.preview_url || null
        }))
      : []
  };
  voiceCache.set(cacheKey, { value, expiresAt: Date.now() + VOICE_CACHE_TTL_MS });
  return value;
}

export async function resolveVoiceId(env, language = 'en', explicitVoiceId = '', { fetchImpl = fetch } = {}) {
  const config = getVoiceConfig(env);
  const configured = resolveVoiceIdFromConfig(config, language, explicitVoiceId);
  if (configured) return configured;
  // Fall back to the provider's catalogue using the requested language.
  const langCode = language === 'zh' || language === 'yue' ? 'zh' : language;
  const catalogue = await listVoices(env, { lang: langCode || undefined, per: 20, fetchImpl });
  const first = catalogue.voices[0]?.voiceId;
  if (!first) throw new VoiceProviderError('no-voice-available', 503);
  return first;
}

function sleepDefault(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function audioUrlFor(config, url) {
  const parsed = new URL(url, `${config.baseUrl}/`);
  return parsed.toString();
}

/**
 * Synthesizes speech via POST /v1/tts and, when queued, polls /v1/tts/result/{task_id}.
 * Returns { audio: Uint8Array, contentType, creditsLeft, taskId }.
 */
export async function synthesizeSpeech(
  env,
  { text, language = 'en', voiceId = '', engine = '', fetchImpl = fetch, sleep = sleepDefault, pollIntervalMs = 1200, maxPolls = 25 } = {}
) {
  const config = getVoiceConfig(env);
  if (!config.apiKey) throw new VoiceProviderError('not-configured', 503);
  const input = String(text || '').trim();
  if (!input) throw new VoiceProviderError('empty-text', 400);
  if (input.length > 5000) throw new VoiceProviderError('text-too-long', 413);
  const chosenVoice = await resolveVoiceId(env, language, voiceId, { fetchImpl });
  const chosenEngine = engine || config.engine;

  const first = await providerJson(config, '/v1/tts', {
    method: 'POST',
    body: { input, voice_id: chosenVoice, engine: chosenEngine, async: true },
    fetchImpl,
    timeoutMs: 20000
  });
  let audioUrl = first?.direct_url || first?.audio_url || '';
  let taskId = first?.task_id || '';
  let creditsLeft = first?.credits_left ?? null;

  if (!audioUrl && taskId) {
    let status = 'processing';
    for (let i = 0; i < maxPolls && status === 'processing'; i += 1) {
      if (i > 0) await sleep(pollIntervalMs);
      const result = await providerJson(config, `/v1/tts/result/${encodeURIComponent(taskId)}`, { fetchImpl, timeoutMs: 8000 });
      creditsLeft = result?.credits_left ?? creditsLeft;
      if (result?.status === 'completed' && result?.audio_url) {
        audioUrl = result.audio_url;
        status = 'completed';
      } else if (result?.status === 'failed') {
        throw new VoiceProviderError('generation-failed', 502, { taskId });
      } else if (result?.audio_url) {
        audioUrl = result.audio_url;
      }
    }
    if (!audioUrl) throw new VoiceProviderError('generation-timeout', 504, { taskId });
  }
  if (!audioUrl) throw new VoiceProviderError('missing-audio-url', 502);

  let audioResp;
  try {
    const target = audioUrlFor(config, audioUrl);
    const sameOrigin = new URL(target).origin === new URL(config.baseUrl).origin;
    audioResp = await fetchImpl(target, {
      headers: sameOrigin ? { Authorization: `Bearer ${config.apiKey}` } : undefined,
      signal: AbortSignal.timeout(30000)
    });
  } catch {
    throw new VoiceProviderError('audio-download-failed', 502);
  }
  if (!audioResp.ok) throw new VoiceProviderError('audio-download-failed', 502, { upstreamStatus: audioResp.status });
  const buffer = await audioResp.arrayBuffer();
  if (!buffer || buffer.byteLength === 0) throw new VoiceProviderError('empty-audio', 502);
  return {
    audio: new Uint8Array(buffer),
    contentType: audioResp.headers?.get?.('content-type') || 'audio/mpeg',
    creditsLeft,
    taskId: taskId || null,
    voiceId: chosenVoice,
    engine: chosenEngine
  };
}

export const elevenLabsOfficialProvider = {
  name: 'elevenlabsofficial',
  checkAccount: checkVoiceAccount,
  listVoices,
  resolveVoiceId: (env, language, voiceId, opts) => resolveVoiceId(env, language, voiceId, opts),
  synthesize: (env, params) => synthesizeSpeech(env, params)
};
