import { checkRateLimit } from '../../ai-guide.mjs';

// Server-side ElevenLabs speech proxy. The provider key exists only in the
// server environment; when it is absent this endpoint answers 503 so the
// client falls back to the browser voice and labels it as such.

const MAX_TEXT = 800;

const LANG_VOICE_ENV = {
  en: 'ELEVENLABS_VOICE_ID_EN',
  ms: 'ELEVENLABS_VOICE_ID_MS',
  zh: 'ELEVENLABS_VOICE_ID_ZH',
  yue: 'ELEVENLABS_VOICE_ID_YUE'
};

export async function onRequestPost({ request, env }) {
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!checkRateLimit(clientIp, env)) {
    return Response.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 });
  }

  const apiKey = env?.ELEVENLABS_API_KEY;
  if (!apiKey) {
    return Response.json({ error: 'Speech provider not configured', provider: 'browser' }, { status: 503 });
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const text = typeof body?.text === 'string' ? body.text.trim() : '';
  if (!text) {
    return Response.json({ error: 'Text is required' }, { status: 400 });
  }
  if (text.length > MAX_TEXT) {
    return Response.json({ error: 'Text too long' }, { status: 413 });
  }
  const language = ['en', 'ms', 'zh', 'yue'].includes(body?.language) ? body.language : 'en';
  const voiceId = env[LANG_VOICE_ENV[language]] || env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
  const modelId = env.ELEVENLABS_MODEL_ID || 'eleven_multilingual_v2';

  try {
    const resp = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg'
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
        voice_settings: { stability: 0.45, similarity_boost: 0.75 }
      }),
      signal: AbortSignal.timeout(12000)
    });
    if (!resp.ok) {
      return Response.json({ error: 'Speech provider unavailable', provider: 'browser' }, { status: 502 });
    }
    const audio = await resp.arrayBuffer();
    return new Response(audio, {
      headers: {
        'Content-Type': 'audio/mpeg',
        'Cache-Control': 'private, max-age=3600'
      }
    });
  } catch {
    return Response.json({ error: 'Speech provider timed out', provider: 'browser' }, { status: 504 });
  }
}
