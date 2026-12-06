import { checkRateLimit, generateAiGuideResponse } from '../../ai-guide.mjs';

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

  try {
    const answer = await generateAiGuideResponse({
      question,
      place: typeof body.place === 'string' ? body.place : '',
      language: typeof body.language === 'string' ? body.language : 'en',
      knowledgeContext: typeof body.knowledgeContext === 'string' ? body.knowledgeContext : ''
    }, env);
    return Response.json(answer, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('MAIG AI request failed', error.name);
    return Response.json({ error: 'Failed to process AI question.' }, { status: 500 });
  }
}
