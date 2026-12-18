import { checkRateLimit } from '../../ai-guide.mjs';
import { VoiceProviderError } from '../_lib/elevenlabsOfficial.mjs';
import { getOrGenerateNarration } from '../_lib/narrationLibrary.mjs';

const MAX_TEXT_CHARS = 3000;

function json(data, status = 200) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Server-side narration endpoint (ElevenLabsOfficial, key held server-side).
 * Caches generated audio in the narration library (R2/KV/memory) so a stop is
 * generated once and reused. When no provider is configured it returns 503 so
 * the client falls back to browser speech.
 */
export async function onRequestPost({ request, env = {}, fetch: fetchOverride }) {
  // Fail closed before parsing, cache lookup or contacting any voice vendor.
  if (env.PAID_VOICE_ENABLED !== 'true') {
    return json({ error: 'Paid voice disabled', provider: 'browser', reason: 'paid_voice_disabled' }, 503);
  }
  const fetchImpl = fetchOverride || fetch;
  const clientIp = request.headers?.get?.('CF-Connecting-IP') || 'unknown';
  if (!checkRateLimit(clientIp, env)) {
    return json({ error: 'Too many requests. Please wait a moment.' }, 429);
  }
  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Invalid JSON' }, 400);
  }
  const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
  const language = typeof payload?.language === 'string' ? payload.language.slice(0, 12) : 'en';
  const voiceId = typeof payload?.voiceId === 'string' ? payload.voiceId.slice(0, 80) : '';
  const engine = typeof payload?.engine === 'string' ? payload.engine.slice(0, 20) : '';
  if (!text) return json({ error: 'text is required' }, 400);
  if (text.length > MAX_TEXT_CHARS) return json({ error: 'text is too long', limit: MAX_TEXT_CHARS }, 413);
  if (!env.ELEVENLABSOFFICIAL_API_KEY && !env.ELEVENLABS_API_KEY) {
    return json({ error: 'Speech provider not configured', provider: 'browser' }, 503);
  }
  try {
    const result = await getOrGenerateNarration({
      env,
      text,
      language,
      voiceId,
      engine,
      allowGenerate: true,
      fetchImpl
    });
    const audio = result.audio instanceof Uint8Array ? result.audio : new Uint8Array(result.audio);
    return new Response(audio, {
      status: 200,
      headers: {
        'Content-Type': result.contentType || 'audio/mpeg',
        'Content-Length': String(audio.byteLength),
        'Cache-Control': 'public, max-age=86400',
        'X-Voice-Provider': result.meta?.provider || 'elevenlabsofficial',
        'X-Narration-Cache': result.hit ? 'hit' : 'miss',
        'X-Narration-Key': result.key,
        'X-Narration-Store': result.store || 'memory'
      }
    });
  } catch (err) {
    if (err instanceof VoiceProviderError) {
      const status = err.status === 429 ? 429 : err.status === 400 || err.status === 413 ? err.status : 503;
      return json(
        { error: 'Speech provider unavailable', reason: err.code, provider: 'browser' },
        status
      );
    }
    return json({ error: 'Speech provider unavailable', provider: 'browser' }, 503);
  }
}

export function onRequestGet() {
  return json({ error: 'Use POST with { text, language }' }, 405);
}
