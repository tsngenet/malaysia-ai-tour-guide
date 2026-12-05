// Server only. Never import credentials into the Vite client bundle.
export function isGeminiEndpoint(endpoint) {
  try {
    const url = new URL(endpoint);
    return url.protocol === 'https:' && url.hostname === 'generativelanguage.googleapis.com';
  } catch {
    return false;
  }
}

export function resolveAiProvider(env = process.env) {
  const hcnKey = env.HCNSEC_API_KEY || env.MAIG_Staging;
  const customEndpoint = env.AI_ENDPOINT || (hcnKey ? 'https://api.hcnsec.cn/v1/chat/completions' : undefined);
  const configuredTimeout = Number(env.AI_TIMEOUT_MS || 12000);
  return {
    customEndpoint,
    customKey: env.AI_ENDPOINT ? (env.AI_API_KEY || hcnKey) : (hcnKey || env.AI_API_KEY),
    geminiApiKey: env.GEMINI_API_KEY || ((!customEndpoint || isGeminiEndpoint(customEndpoint)) ? env.AI_API_KEY : undefined),
    timeoutMs: Number.isFinite(configuredTimeout) && configuredTimeout > 0
      ? Math.min(configuredTimeout, 30000) : 12000
  };
}
