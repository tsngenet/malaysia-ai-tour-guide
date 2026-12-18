import { checkRateLimit, generateAiGuideResponse, sanitizeHistory } from '../../ai-guide.mjs';

// Avoid shared edge-cache answers: a question can contain passenger-specific
// context and the legacy key truncated grounding data.
const noStoreJson = (data, status = 200) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store' }
});

export async function onRequestPost({ request, env }) {
  const clientIp = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!checkRateLimit(clientIp, env)) {
    return noStoreJson({ error: 'Too many requests. Please wait a moment.' }, 429);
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
        return noStoreJson({ error: 'Request too large' }, 413);
      }
      raw += decoder.decode(value, { stream: true });
    }
    body = JSON.parse(raw + decoder.decode());
  } catch {
    return noStoreJson({ error: 'Invalid JSON' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) return noStoreJson({ error: 'Invalid request body' }, 400);
  const question = typeof body?.question === 'string' ? body.question.trim() : '';
  if (!question) {
    return noStoreJson({ error: 'Question is required' }, 400);
  }

  if (question.length > 2000) return noStoreJson({ error: 'Question too long' }, 413);
  const history = sanitizeHistory(body?.history);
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

    return Response.json(answer, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('MAIG AI request failed', error.name);
    return noStoreJson({ error: 'Failed to process AI question.' }, 500);
  }
}
