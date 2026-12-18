import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractModelIds,
  modelsEndpointFor,
  pickSupportedModel,
  resetModelCatalogueCacheForTests
} from '../ai-model-catalogue.mjs';
import { generateAiGuideResponse, sanitizeHistory } from '../ai-guide.mjs';
import { onRequestGet as aiStatusGet } from '../functions/api/ai-status.js';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

const HCNSEC_ENV = {
  MAIG_Staging: 'hcns-secret-key',
  AI_ENDPOINT: 'https://api.hcnsec.cn/v1/chat/completions',
  AI_RATE_LIMIT_PER_MIN: '1000',
  AI_DAILY_LIMIT: '1000'
};

test('model catalogue helpers parse endpoint and provider model lists', () => {
  assert.equal(
    modelsEndpointFor('https://api.hcnsec.cn/v1/chat/completions'),
    'https://api.hcnsec.cn/v1/models'
  );
  assert.deepEqual(
    extractModelIds({ data: [{ id: 'gpt-4o-mini' }, { id: 'deepseek-chat' }, 'gpt-4o-mini'] }),
    ['gpt-4o-mini', 'deepseek-chat']
  );
  const selection = pickSupportedModel({ AI_MODEL: 'not-served' }, { ok: true, models: ['deepseek-v3', 'gpt-4o-mini'] });
  assert.equal(selection.model, 'gpt-4o-mini');
  assert.equal(selection.source, 'catalogue');
  assert.equal(selection.configuredUnsupported, true);
});

test('generateAiGuideResponse uses catalogue model, sends history and grounding, labels live AI', async () => {
  resetModelCatalogueCacheForTests();
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/v1/models')) {
      return jsonResponse({ data: [{ id: 'deepseek-chat' }, { id: 'gpt-4o-mini' }] });
    }
    return jsonResponse({ choices: [{ message: { content: 'Melaka was a trading port.' } }] });
  };
  const history = [
    { role: 'user', content: 'Where are we?' },
    { role: 'assistant', content: 'We are near A Famosa.' },
    { role: 'system', content: 'ignored' }
  ];
  const result = await generateAiGuideResponse(
    {
      question: 'Tell me more about its history',
      place: 'A Famosa',
      currentStop: 'A Famosa',
      itinerary: [{ order: 1, title: 'A Famosa', current: true }],
      location: { lat: 2.19, lng: 102.25 },
      language: 'en',
      history,
      sessionId: 'sess-123'
    },
    HCNSEC_ENV,
    { fetchImpl }
  );
  assert.equal(result.provider, 'custom');
  assert.equal(result.live, true);
  assert.equal(result.model, 'gpt-4o-mini');
  assert.equal(result.sessionId, 'sess-123');
  const chat = calls.find((c) => c.url.endsWith('/chat/completions'));
  const payload = JSON.parse(chat.init.body);
  assert.equal(payload.model, 'gpt-4o-mini');
  assert.equal(payload.messages[0].role, 'system');
  assert.match(payload.messages[0].content, /A Famosa/);
  assert.deepEqual(payload.messages.slice(1, 3), [
    { role: 'user', content: 'Where are we?' },
    { role: 'assistant', content: 'We are near A Famosa.' }
  ]);
  assert.equal(payload.messages.at(-1).content, 'Tell me more about its history');
  assert.ok(!JSON.stringify(result).includes('hcns-secret-key'));
});

test('provider failure is never presented as live AI success', async () => {
  resetModelCatalogueCacheForTests();
  const fetchImpl = async () => { throw new Error('network down'); };
  const result = await generateAiGuideResponse(
    { question: 'Unique failing question 991', place: 'Melaka', language: 'en' },
    HCNSEC_ENV,
    { fetchImpl }
  );
  assert.equal(result.provider, 'local-fallback');
  assert.equal(result.live, false);
  assert.equal(result.fallback, true);
  assert.ok(result.answer.length > 0);
});

test('sanitizeHistory bounds size and drops invalid entries', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
  const cleaned = sanitizeHistory([{ role: 'system', content: 'x' }, { role: 'user', content: '' }, ...many]);
  assert.equal(cleaned.length, 12);
  assert.ok(cleaned.every((entry) => entry.role === 'user' || entry.role === 'assistant'));
  assert.equal(cleaned.at(-1).content, 'm19');
});

test('AI status endpoint reports catalogue and model without leaking keys', async () => {
  resetModelCatalogueCacheForTests();
  const fetchImpl = async () => jsonResponse({ data: [{ id: 'gpt-4o-mini' }, { id: 'deepseek-chat' }] });
  const res = await aiStatusGet({ env: { ...HCNSEC_ENV, AI_MODEL: 'deepseek-chat' }, fetch: fetchImpl });
  const body = await res.json();
  assert.equal(body.configured, true);
  assert.equal(body.provider, 'hcnsec');
  assert.equal(body.model, 'deepseek-chat');
  assert.equal(body.catalogue.ok, true);
  assert.equal(body.catalogue.count, 2);
  assert.equal(body.secretNames.hcnsec, true);
  assert.ok(!JSON.stringify(body).includes('hcns-secret-key'));
});

test('two passenger sessions with same question cannot reuse personalized AI responses', async () => {
  resetModelCatalogueCacheForTests();
  let calls = 0;
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/v1/models')) return jsonResponse({data:[{id:'gpt-4o-mini'}]});
    calls++;
    return jsonResponse({choices:[{message:{content:'Reply '+calls}}]});
  };
  const args={question:'What next?',place:'Batu Caves',history:[{role:'user',content:'First'}]};
  const a=await generateAiGuideResponse({...args,sessionId:'a'},HCNSEC_ENV,{fetchImpl});
  const b=await generateAiGuideResponse({...args,sessionId:'b'},HCNSEC_ENV,{fetchImpl});
  assert.equal(a.cached,false); assert.equal(b.cached,false);
  assert.notEqual(a.answer,b.answer); assert.equal(calls,2);
});
