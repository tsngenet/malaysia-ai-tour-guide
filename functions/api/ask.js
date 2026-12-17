import { checkRateLimit, generateAiGuideResponse, sanitizeHistory } from '../../ai-guide.mjs';

// Workers isolates are ephemeral: the in-memory cache in ai-guide.mjs only helps
// requests landing on the same isolate. Mirror successful answers in the
// Cloudflare edge cache so repeated questions do not re-pay the provider timeout.
const EDGE_CACHE_TTL = 30 * 60;

function edgeCacheKey(body) {
  const history = sanitizeHistory(body.history);
  const hash = JSON.stringify({
    q: (body.question || '').toLowerCase(),
    place: body.place || '',
    lang: body.language || 'en',
    kc: String(body.knowledgeContext || '').slice(0, 120),
    h: history.map((entry) => `${entry.role[0]}${entry.content.length}`).join(',')
  });
  return new Request(`https://maig-edge-cache.internal/api/ask?${encodeURIComponent(hash)}`, {
    method: 'GET'
  });
}

export async function onRequestPost({ request, env }) {
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!checkRateLimit(clientIp, env)) {
    return Response.json({ error: 'Too many requests. Please wait a moment.' }, { status: 429 });
  }

  const reader = request.body?.getReader();
  let body;
  try {
    const decoder = new TextDecoder();
    let raw = '';
    let length = 0;
    while (reader) {
      const { value, done } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 20000) {
        await reader.cancel();
        return Response.json({ error: 'Request too large' }, { status: 413 });
      }
      raw += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(raw + decoder.decode());
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) {
    return Response.json({ error: 'Question is required' }, { status: 400 });
  }

  const history = sanitizeHistory(body?.history);
  // Never place multi-turn conversations in the shared edge cache.
  const hasEdgeCache = history.length === 0 && typeof caches !== 'undefined' && typeof caches.default !== 'undefined';
  if (hasEdgeCache) {
    try {
      const hit = await caches.default.match(edgeCacheKey(body));
      if (hit) {
        const cachedAnswer = await hit.json();
        return Response.json({ ...cachedAnswer, cached: true, edgeCached: true }, {
          headers: { 'Cache-Control': 'no-store' }
        });
      }
    } catch {
      // Edge cache is an optimization; never fail the request on it.
    }
  }

  const itinerary = Array.isArray(body.itinerary)
    ? body.itinerary.slice(0, 30).map((s) => ({
        order: Number.isFinite(s?.order) ? s.order : null,
        title: typeof s?.title === 'string' ? s.title.slice(0, 120) : '',
        current: s?.current === true
      })).filter((s) => s.title)
    : [];
  const location = body.location && typeof body.location === 'object'
    ? {
        lat: Number.isFinite(body.location.lat) ? body.location.lat : null,
        lng: Number.isFinite(body.location.lng) ? body.location.lng : null,
        currentStatus: typeof body.location.currentStatus === 'string' ? body.location.currentStatus.slice(0, 40) : null
      }
    : null;

  try {
    const answer = await generateAiGuideResponse({
      question,
      place: typeof body.place === 'string' ? body.place : '',
      placeId: typeof body.placeId === 'string' ? body.placeId : '',
      tourId: typeof body.tourId === 'string' ? body.tourId : '',
      currentStop: typeof body.currentStop === 'string' ? body.currentStop : '',
      itinerary,
      location,
      journeyStopIndex: Number.isFinite(body.journeyStopIndex) ? body.journeyStopIndex : null,
      journeyStopCount: Number.isFinite(body.journeyStopCount) ? body.journeyStopCount : null,
      language: typeof body.language === 'string' ? body.language : 'en',
      knowledgeContext: typeof body.knowledgeContext === 'string' ? body.knowledgeContext : '',
      history,
      sessionId: typeof body.sessionId === 'string' ? body.sessionId.slice(0, 80) : ''
    }, env);

    // Redacted diagnostic: provider outcome and duration only, never key values.
    console.log(JSON.stringify({
      evt: 'maig_ai',
      provider: answer.provider,
      cached: answer.cached === true,
      ms: answer.elapsedMs
    }));

    if (answer.provider !== 'local-fallback' && history.length === 0 && hasEdgeCache) {
      try {
        await caches.default.put(edgeCacheKey(body), new Response(JSON.stringify(answer), {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': `private, max-age=${EDGE_CACHE_TTL}`
          }
        }));
      } catch {
        // Ignore edge-cache write failures.
      }
    }

    return Response.json(answer, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('MAIG AI request failed', error.name);
    return Response.json({ error: 'Failed to process AI question.' }, { status: 500 });
  }
}
