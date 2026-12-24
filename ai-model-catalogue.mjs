/**
 * Server-only provider model catalogue discovery for OpenAI-compatible endpoints
 * (HCNSEC at https://api.hcnsec.cn/v1). The catalogue (`GET /v1/models`) is
 * read-only and cached per isolate, so the chat call always uses a model the
 * provider actually advertises instead of guessing.
 */

export const MODEL_CACHE_TTL_MS = 10 * 60 * 1000;
export const MODEL_FAILURE_TTL_MS = 60 * 1000;
const DEFAULT_HCNSEC_MODEL = 'gpt-4o-mini';

const catalogueCache = new Map();
const modelPreference = ['gpt-4.1-mini', 'gpt-4o-mini', 'gpt-4o', 'deepseek-chat', 'claude-sonnet', 'gemini-flash'];

export function modelsEndpointFor(endpoint, env = {}) {
  if (env.AI_MODELS_ENDPOINT) return env.AI_MODELS_ENDPOINT;
  try {
    const url = new URL(endpoint);
    if (url.pathname.endsWith('/chat/completions')) {
      url.pathname = url.pathname.slice(0, -'/chat/completions'.length) + '/models';
    } else if (url.pathname.endsWith('/')) {
      url.pathname = `${url.pathname}models`;
    } else {
      url.pathname = `${url.pathname}/models`;
    }
    url.search = '';
    return url.toString();
  } catch {
    return null;
  }
}

export function extractModelIds(data) {
  const raw = Array.isArray(data) ? data
    : Array.isArray(data?.data) ? data.data
    : Array.isArray(data?.models) ? data.models
    : [];
  const ids = [];
  for (const item of raw) {
    const id = typeof item === 'string' ? item : item?.id || item?.model || item?.name;
    if (typeof id === 'string' && id.trim() && !ids.includes(id.trim())) ids.push(id.trim());
  }
  return ids;
}

export function resetModelCatalogueCacheForTests() {
  catalogueCache.clear();
}

export async function fetchModelCatalogue(config, env = {}, { fetchImpl = fetch } = {}) {
  const endpoint = modelsEndpointFor(config.customEndpoint, env);
  if (!endpoint || !config.customKey) return { ok: false, reason: 'not-configured', models: [] };
  const cached = catalogueCache.get(endpoint);
  const now = Date.now();
  if (cached && cached.expiresAt > now) return cached.value;
  try {
    const resp = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${config.customKey}`, Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(Math.min(config.timeoutMs || 6000, 6000))
    });
    if (!resp.ok) {
      const value = { ok: false, reason: resp.status === 401 || resp.status === 403 ? 'unauthorized' : 'unavailable', status: resp.status, models: [] };
      catalogueCache.set(endpoint, { value, expiresAt: now + MODEL_FAILURE_TTL_MS });
      return value;
    }
    const data = await resp.json();
    const models = extractModelIds(data);
    const value = models.length > 0
      ? { ok: true, models, endpoint, fetchedAt: new Date().toISOString() }
      : { ok: false, reason: 'empty-catalogue', endpoint, models: [] };
    catalogueCache.set(endpoint, { value, expiresAt: now + MODEL_CACHE_TTL_MS });
    return value;
  } catch (err) {
    const value = { ok: false, reason: err?.name === 'TimeoutError' ? 'timeout' : 'unreachable', models: [] };
    catalogueCache.set(endpoint, { value, expiresAt: now + MODEL_FAILURE_TTL_MS });
    return value;
  }
}

export function pickSupportedModel(env = {}, catalogue = { ok: false, models: [] }) {
  const configured = env.AI_MODEL || '';
  const models = Array.isArray(catalogue.models) ? catalogue.models : [];
  if (catalogue.ok && models.length > 0) {
    if (configured && models.includes(configured)) return { model: configured, source: 'configured', configuredUnsupported: false };
    const preferred = modelPreference.find((needle) => models.find((m) => m.toLowerCase().includes(needle)));
    const chosen = preferred
      ? models.find((m) => m.toLowerCase().includes(preferred)) || preferred
      : models[0];
    return { model: chosen, source: 'catalogue', configuredUnsupported: Boolean(configured) };
  }
  return { model: configured || env.AI_DEFAULT_MODEL || DEFAULT_HCNSEC_MODEL, source: 'default', configuredUnsupported: false };
}

export async function selectProviderModel(env = {}, config, { fetchImpl = fetch } = {}) {
  const catalogue = await fetchModelCatalogue(config, env, { fetchImpl });
  const selection = pickSupportedModel(env, catalogue);
  return { ...selection, catalogue };
}

export async function getAiIntegrationStatus(env = {}, config, { fetchImpl = fetch } = {}) {
  const isGemini = config.customEndpoint && /generativelanguage\.googleapis\.com$/.test(new URL(config.customEndpoint).hostname);
  if (isGemini) {
    return {
      configured: Boolean(config.geminiApiKey || config.customKey),
      provider: 'gemini',
      endpointHost: 'generativelanguage.googleapis.com',
      model: env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
      catalogue: { ok: false, reason: 'provider-uses-fixed-model', models: [] }
    };
  }
  if (!config.customEndpoint) return { configured: false, provider: 'none', endpointHost: null, model: null, catalogue: { ok: false, reason: 'not-configured', models: [] } };
  let host = null;
  try { host = new URL(config.customEndpoint).hostname; } catch { host = null; }
  const selection = await selectProviderModel(env, config, { fetchImpl });
  return {
    configured: Boolean(config.customKey),
    provider: host === 'api.hcnsec.cn' ? 'hcnsec' : 'openai-compatible',
    endpointHost: host,
    model: selection.model,
    modelSource: selection.source,
    configuredUnsupported: selection.configuredUnsupported,
    catalogue: {
      ok: selection.catalogue.ok,
      reason: selection.catalogue.reason,
      count: selection.catalogue.models.length,
      models: selection.catalogue.models.slice(0, 100)
    }
  };
}
