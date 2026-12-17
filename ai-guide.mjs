import { resolveAiProvider, isGeminiEndpoint } from './ai-provider-config.mjs';
import { selectProviderModel } from './ai-model-catalogue.mjs';

export function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .slice(-12)
    .map((entry) => ({
      role: entry?.role === 'assistant' ? 'assistant' : entry?.role === 'user' ? 'user' : null,
      content: typeof entry?.content === 'string' ? entry.content.trim().slice(0, 1200) : ''
    }))
    .filter((entry) => entry.role && entry.content);
}

// Provider-independent AI response cache & cost-control guardrails
const AI_CACHE_TTL_MS = 30 * 60 * 1000;
const AI_CACHE_MAX = 500;

const aiCache = new Map();
const ipRateBuckets = new Map();
let dailyUsage = { day: new Date().toISOString().slice(0, 10), calls: 0 };

function ttsLangFor(lang = 'en') {
  if (lang === 'ms') return 'ms-MY';
  if (lang === 'zh') return 'zh-CN';
  if (lang === 'yue') return 'zh-HK';
  return 'en-MY';
}

export function checkRateLimit(ip, env) {
  const limit = Number(env.AI_RATE_LIMIT_PER_MIN || 30);
  const now = Date.now();
  const bucket = (ipRateBuckets.get(ip) || []).filter((ts) => now - ts < 60000);
  if (bucket.length >= limit) return false;
  bucket.push(now);
  ipRateBuckets.set(ip, bucket);
  return true;
}

function canUseExternalAi(env) {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyUsage.day !== today) dailyUsage = { day: today, calls: 0 };
  return dailyUsage.calls < Number(env.AI_DAILY_LIMIT || 500);
}

function recordExternalAiCall() {
  const today = new Date().toISOString().slice(0, 10);
  if (dailyUsage.day !== today) dailyUsage = { day: today, calls: 0 };
  dailyUsage.calls += 1;
}

function getCachedAi(key) {
  const entry = aiCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > AI_CACHE_TTL_MS) {
    aiCache.delete(key);
    return null;
  }
  return entry;
}

function setCachedAi(key, value) {
  if (aiCache.size >= AI_CACHE_MAX) {
    const oldest = aiCache.keys().next().value;
    if (oldest) aiCache.delete(oldest);
  }
  aiCache.set(key, { ...value, ts: Date.now() });
}

/**
 * Server-side AI Provider Layer
 * Supports:
 * 1. Google Gemini via GEMINI_API_KEY
 * 2. OpenAI-compatible / Custom endpoint via AI_ENDPOINT + AI_API_KEY
 * 3. Graceful Grounded Fallback: Provides reliable answers from vetted knowledge store
 */
export async function generateAiGuideResponse({ question, place, placeId, tourId, currentStop = '', itinerary = [], location = null, journeyStopIndex = null, journeyStopCount = null, language = 'en', knowledgeContext = '', history = [], sessionId = '' }, env, { fetchImpl = fetch } = {}) {
  const startedAt = Date.now();
  const conversation = sanitizeHistory(history);
  const groundingKey = [
    placeId || '',
    tourId || '',
    currentStop || '',
    location ? `${location.lat ?? ''},${location.lng ?? ''},${location.currentStatus || ''}` : '',
    journeyStopIndex ?? '',
    journeyStopCount ?? '',
    Array.isArray(itinerary) ? itinerary.map((s) => `${s.order ?? ''}:${s.title || ''}${s.current ? '*' : ''}`).join('|') : '',
    conversation.length ? `h${conversation.length}:${conversation.map((h) => `${h.role[0]}${h.content.length}`).join(',')}` : ''
  ].join('~');
  const cacheKey = `${language}::${String(place || '').toLowerCase()}::${question.toLowerCase()}::${String(knowledgeContext).slice(0, 120)}::${groundingKey.slice(0, 260)}`;
  const cached = getCachedAi(cacheKey);
  if (cached) {
    return {
      answer: cached.answer,
      cached: true,
      provider: cached.provider,
      live: cached.live === true,
      fallback: cached.provider === 'local-fallback',
      model: cached.model,
      ttsLang: ttsLangFor(language),
      elapsedMs: 0
    };
  }

  const { geminiApiKey, customEndpoint, customKey, timeoutMs } = resolveAiProvider(env);

  const contextBlock = knowledgeContext
    ? `\n\nApproved Site Knowledge & Driver Observations:\n${knowledgeContext}`
    : '';

  const groundingLines = [];
  if (tourId) groundingLines.push(`Tour: ${tourId}`);
  if (placeId) groundingLines.push(`Current stop placeId: ${placeId}`);
  if (currentStop) groundingLines.push(`Current itinerary stop: ${currentStop}`);
  if (Number.isFinite(journeyStopIndex) && Number.isFinite(journeyStopCount)) {
    groundingLines.push(`Journey progress: stop ${journeyStopIndex + 1} of ${journeyStopCount}`);
  }
  if (Array.isArray(itinerary) && itinerary.length > 0) {
    groundingLines.push(`Passenger itinerary: ${itinerary.map((s) => `${s.order ?? '?'}. ${s.title}${s.current ? ' (current)' : ''}`).join('; ')}`);
  }
  if (location && (location.lat != null || location.currentStatus)) {
    groundingLines.push(`Passenger location context: ${location.currentStatus || 'moving'}${location.lat != null && location.lng != null ? ` at ${Number(location.lat).toFixed(5)},${Number(location.lng).toFixed(5)}` : ''}`);
  }
  const groundingBlock = groundingLines.length
    ? `\n\nJourney grounding (use for "where am I", "what is next", and "what should I look out for":\n${groundingLines.join('\n')})`
    : '';

  const systemInstruction = `You are the Malaysia AI Interactive Guide (MAIG) passenger assistant for tourists travelling in a vehicle across Malaysia.
Current stop: "${place || 'Malaysia'}".
Passenger language: "${language}".${groundingBlock}${contextBlock}
Instructions:
- Provide an informative, welcoming, and concise response (under 120 words) tailored to a passenger on the road.
- Prioritise the supplied approved site knowledge above.
- Only state verified Malaysian cultural, historical, and practical information.
- Clearly distinguish local folklore or legends from verified historical facts.
- If unsure about specific current opening times or prices, clearly advise the passenger to verify with the site counter or tour driver.
- Do NOT hallucinate unverified historical or commercial claims.
- Reply in the passenger's language (${language}; if yue, use natural Cantonese).`;

  // 1. Google Gemini REST API
  if (geminiApiKey && canUseExternalAi(env) && (!customEndpoint || isGeminiEndpoint(customEndpoint))) {
    try {
      recordExternalAiCall();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(env.GEMINI_MODEL || 'gemini-3.1-flash-lite')}:generateContent`;
      const payload = {
        contents: [
          {
            role: 'user',
            parts: [
              { text: `${systemInstruction}\n\nPassenger Question: "${question}"` }
            ]
          }
        ],
        generationConfig: {
          temperature: 0.4,
          maxOutputTokens: 300
        }
      };

      const resp = await fetch(url, {
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': geminiApiKey },
        body: JSON.stringify(payload)
      });

      if (resp.ok) {
        const data = await resp.json();
        const candidate = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (candidate) {
          const answer = candidate.trim();
          const meta = { answer, provider: 'gemini', live: true };
          setCachedAi(cacheKey, meta);
          return { ...meta, cached: false, ttsLang: ttsLangFor(language), elapsedMs: Date.now() - startedAt };
        }
      }
    } catch (err) {
      console.warn('Gemini API call failed, falling back to local provider:', err.message);
    }
  }

  // 2. Generic OpenAI-compatible endpoint (HCNSEC): use the provider's model catalogue.
  if (customEndpoint && customKey && !isGeminiEndpoint(customEndpoint) && canUseExternalAi(env)) {
    try {
      const selection = await selectProviderModel(env, { customEndpoint, customKey, timeoutMs }, { fetchImpl });
      recordExternalAiCall();
      const conversationMessages = conversation.map((entry) => ({ role: entry.role, content: entry.content }));
      const resp = await fetchImpl(customEndpoint, {
        redirect: 'error',
        signal: AbortSignal.timeout(timeoutMs),
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${customKey}`
        },
        body: JSON.stringify({
          model: selection.model,
          messages: [
            { role: 'system', content: systemInstruction },
            ...conversationMessages,
            { role: 'user', content: question }
          ]
        })
      });

      if (resp.ok) {
        const data = await resp.json();
        const candidate = data.choices?.[0]?.message?.content;
        if (typeof candidate === 'string' && candidate.trim()) {
          const answer = candidate.trim();
          const meta = {
            answer,
            provider: 'custom',
            live: true,
            model: selection.model,
            modelSource: selection.source,
            sessionId: sessionId ? String(sessionId).slice(0, 80) : null
          };
          setCachedAi(cacheKey, meta);
          return { ...meta, cached: false, ttsLang: ttsLangFor(language), elapsedMs: Date.now() - startedAt };
        }
      }
    } catch (err) {
      console.warn('Custom AI endpoint failed, falling back to local provider:', err.code || err.name);
    }
  }

  // 3. Grounded Fallback: Reliable local knowledge matching
  const fallbackAnswer = generateGroundedFallbackResponse(question, place, language, knowledgeContext);
  const fallbackMeta = { answer: fallbackAnswer, provider: 'local-fallback', live: false, fallback: true };
  setCachedAi(cacheKey, fallbackMeta);
  return { ...fallbackMeta, cached: false, ttsLang: ttsLangFor(language), elapsedMs: Date.now() - startedAt };
}

function generateGroundedFallbackResponse(question, place, lang, knowledgeContext = '') {
  const q = question.toLowerCase();
  const p = (place || '').toLowerCase();
  const effectiveLang = lang === 'yue' ? 'yue' : (/[\u4e00-\u9fa5]/.test(question) && lang === 'en' ? 'zh' : lang);

  const isBatuCaves = /\bbatu\s+caves?\b/i.test(p) || /\bbatu\s+caves?\b/i.test(q) || p.includes('黑风洞') || q.includes('黑风洞');
  const isNationalMosque = p.includes('negara') || q.includes('negara') || p.includes('国家清真寺') || q.includes('国家清真寺');
  const isPutra = (
    p.includes('putra') || p.includes('pink') || p.includes('布特拉') || p.includes('粉红') ||
    q.includes('putra') || q.includes('pink') || q.includes('布特拉') || q.includes('粉红') ||
    p.includes('putrajaya') || q.includes('putrajaya')
  ) && !isNationalMosque;
  const isMelaka = p.includes('melaka') || p.includes('dutch') || p.includes('famosa') || p.includes('jonker') || q.includes('melaka');

  if (effectiveLang === 'yue') {
    if (q.includes('食') || q.includes('美食') || q.includes('餐廳')) {
      if (isMelaka) return '喺馬六甲雞場街一帶，最出名係海南雞飯粒、娘惹叻沙（Nyonya Laksa）同椰糖煎蕊（Cendol），記得試吓！';
      if (isBatuCaves) return '黑風洞山腳入口處有新鮮開椰水（約 RM 6–8），仲有地道印度煎餅（Roti Canai）同拉茶。';
      return '馬來西亞沿途有豐富嘅馬來、華人同印度美食，推薦試吓椰漿飯（Nasi Lemak）、沙爹同新鮮熱帶水果。';
    }
    return `關於 ${place || '呢個景點'}：呢度係馬來西亞好有代表性嘅文化地標。歡迎一邊欣賞風景，一邊問我周邊實用貼士！`;
  }

  if (effectiveLang === 'zh') {
    if (q.includes('吃') || q.includes('美食') || q.includes('餐')) {
      if (isMelaka) return '马六甲最著名的特色美食包括鸡场街的海南鸡饭粒、娘惹叻沙（Nyonya Laksa）、椰糖煎蕊（Cendol）以及娘惹传统糕点。许多店铺营业至傍晚。';
      if (isBatuCaves) return '黑风洞山下入口处有新鲜现剖椰子水（约RM 6-8）以及地道的南印度飞饼（Roti Canai）与拉茶。';
      return '马来西亚沿途汇聚了马来、华人与印度多元美食。推荐品尝椰浆饭（Nasi Lemak）、沙爹（Satay）及新鲜热带水果。';
    }
    if (q.includes('衣') || q.includes('服装') || q.includes('着装') || q.includes('礼仪')) {
      if (isPutra) return '布特拉清真寺要求非穆斯林访客着装遮盖双肩与膝盖，女性需遮盖头发。清真寺游客入口处提供免费连帽红袍租借。';
      if (isNationalMosque) return '国家清真寺（Masjid Negara）要求访客着装庄重大方，双肩与膝盖需遮盖。入口处备有紫色长袍与女性头巾供借用。';
      if (isBatuCaves) return '进入黑风洞庙宇需穿着过膝裤或长裙，双肩需遮盖。现场也提供围纱租赁服务。';
      return '参观马来西亚宗教及文化场所时，建议穿着得体舒适，避免露出肩膀和膝盖，进入寺庙前请脱鞋。';
    }
    return `关于 ${place || '此景点'}：这是马来西亚著名的文化地标。您可以边欣赏独特的建筑与历史风貌，边向我们随时询问周边实用出行贴士！`;
  }

  if (effectiveLang === 'ms') {
    if (q.includes('makan') || q.includes('restoran')) {
      if (isMelaka) return 'Di Melaka dan Jonker Street, anda boleh menikmati nasi ayam bebola, cendol gula Melaka, dan masakan Nyonya asli.';
      return 'Malaysia kaya dengan pelbagai hidangan enak seperti nasi lemak, roti canai, dan buah-buahan tropika segar.';
    }
    return `Mengenai ${place || 'tempat ini'}: Ini adalah mercu tanda menarik di Malaysia. Sila patuhi etika lawatan dan nikmati pemandangan serta warisan sejarah yang unik!`;
  }

  // Default English response
  if (q.includes('food') || q.includes('eat') || q.includes('snack') || q.includes('restaurant')) {
    if (isMelaka) return 'In Melaka, do not miss the famous Hainanese chicken rice balls, traditional Nyonya laksa, and refreshing Gula Melaka cendol near the river!';
    if (isBatuCaves) return 'At the base of Batu Caves, fresh young coconuts (RM 6-8) and authentic Indian snacks like masala vadai and hot teh tarik are highly recommended.';
    return 'Malaysian cuisine is wonderfully diverse! Look out for Nasi Lemak, Roti Canai, Satay, and tropical fruits along your journey.';
  }

  if (q.includes('dress') || q.includes('wear') || q.includes('code') || q.includes('etiquette') || q.includes('rule')) {
    if (isPutra) return 'At Putra Mosque, modest attire covering shoulders and knees is mandatory. Free robes are provided for visitors at the entrance counter.';
    if (isNationalMosque) return 'At the National Mosque (Masjid Negara), modest dress covering shoulders and knees is required. Complimentary purple robes and headscarves are provided at the visitor entrance.';
    if (isBatuCaves) return 'At Batu Caves, knees and shoulders must be covered to climb the 272 stairs to the main temple cave. Sarongs can be rented at the foot of the stairs.';
    return 'For heritage and religious sites in Malaysia, modest dress covering shoulders and knees is required, and shoes should be removed before entering prayer areas.';
  }

  return `${place || 'This stop'} is an iconic Malaysian destination. Enjoy the architecture, take photos from the designated viewing zones, and feel free to ask for driver recommendations or restroom locations!`;
}
