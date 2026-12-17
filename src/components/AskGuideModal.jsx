import React, { useEffect, useRef, useState } from 'react';
import { getTranslation } from '../lib/i18n.js';
import { getGroundedKnowledgeText } from '../data/knowledge.js';
import { generateGroundedAnswer } from '../lib/guideQAFallback.js';
import {plannedTourContext,answerItineraryQuestion} from '../lib/itineraryAssistant.js';
import {
  createSpeechRecognition,
  isSpeechRecognitionSupported,
  speakText,
  stopSpeaking,
  fetchServerSpeech
} from '../lib/voice.js';
import { IconSend, IconClose, IconAsk } from './common/Icons.jsx';

export function AskGuideModal({ currentStop, tour, language, locationContext = null, onClose }) {
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [answerSource, setAnswerSource] = useState('prepared');
  const [micState, setMicState] = useState('idle');
  const [answerSpeaking, setAnswerSpeaking] = useState(false);
  const [voiceMode, setVoiceMode] = useState(null);
  const recognitionRef = useRef(null);
  const usedMicRef = useRef(false);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const historyRef = useRef([]);
  const sessionIdRef = useRef(`ai-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);

  useEffect(() => {
    historyRef.current = [];
  }, [currentStop?.placeId, currentStop?.stopId]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      try {
        recognitionRef.current?.abort?.();
      } catch {
        // ignore
      }
      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {
          // ignore
        }
      }
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
    };
  }, []);

  function stopAnswerAudio() {
    stopSpeaking();
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {
        // ignore
      }
      audioRef.current = null;
    }
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current);
      audioUrlRef.current = null;
    }
    setAnswerSpeaking(false);
  }

  async function speakAnswerText(text) {
    if (!text) return;
    stopSpeaking();
    stopAnswerAudio();
    setAnswerSpeaking(true);
    const server = await fetchServerSpeech(text, language);
    if (server) {
      setVoiceMode('elevenlabs');
      audioUrlRef.current = server.url;
      const audio = new Audio(server.url);
      audioRef.current = audio;
      audio.onended = () => {
        setAnswerSpeaking(false);
        URL.revokeObjectURL(server.url);
        audioUrlRef.current = null;
        audioRef.current = null;
      };
      audio.onerror = () => {
        setAnswerSpeaking(false);
        setVoiceMode('browser');
        speakText(text, language, { onEnd: () => setAnswerSpeaking(false) });
      };
      try {
        await audio.play();
      } catch {
        setAnswerSpeaking(false);
        setVoiceMode('browser');
        speakText(text, language, { onEnd: () => setAnswerSpeaking(false) });
      }
      return;
    }
    setVoiceMode('browser');
    const ok = speakText(text, language, { onEnd: () => setAnswerSpeaking(false) });
    if (!ok) {
      setAnswerSpeaking(false);
      setVoiceMode(null);
    }
  }

  function deliverAnswer(text, source) {
    setAnswer(text);
    setAnswerSource(source);
    if (usedMicRef.current && text) {
      usedMicRef.current = false;
      speakAnswerText(text);
    }
  }

  function startMic() {
    if (!isSpeechRecognitionSupported()) {
      setMicState('unsupported');
      return;
    }
    try {
      const rec = createSpeechRecognition(language, {
        onResult: (transcript) => {
          setQuestion(transcript);
          usedMicRef.current = true;
          handleAsk(transcript);
        },
        onError: () => setMicState('idle'),
        onEnd: () => setMicState('idle')
      });
      if (!rec) {
        setMicState('unsupported');
        return;
      }
      recognitionRef.current = rec;
      setMicState('listening');
      rec.start();
    } catch {
      setMicState('idle');
    }
  }

  function stopMic() {
    try {
      recognitionRef.current?.stop?.();
    } catch {
      // ignore
    }
    setMicState('idle');
  }
  // Enabled by default so Cloudflare Pages Functions serve live AI; static
  // hosting is detected safely by the JSON content-type check and falls back.
  const hasLiveGuideApi = import.meta.env.VITE_GUIDE_API_ENABLED !== 'false';

  const t = (k) => getTranslation(language, k);

  const sampleQuestionsByLang = {
    en: [
      `What is the history of ${currentStop?.name || 'this landmark'}?`,
      'What local food or snacks should I try nearby?',
      'What is the dress code or visitor etiquette here?',
      'What are the best photo angles?'
    ],
    zh: [
      `关于${currentStop?.name || '这里'}有什么历史故事？`,
      '这附近有什么必吃的地道美食或小吃？',
      '参观这里有什么着装要求或文化礼仪？',
      '有哪些绝佳的拍照取景角度？'
    ],
    ms: [
      `Apakah sejarah di sebalik ${currentStop?.name || 'tempat ini'}?`,
      'Apakah makanan atau snek tempatan yang patut dicuba berdekatan?',
      'Apakah etika pakaian atau pantang larang semasa melawat?',
      'Di manakah tempat bergambar paling menarik?'
    ],
    ja: [
      `${currentStop?.name || 'ここ'}の歴史や背景を教えてください。`,
      '周辺で試すべき名物グルメやスナックは何ですか？',
      '訪問時の服装規定やマナーを教えてください。',
      'おすすめの写真撮影スポットはどこですか？'
    ],
    ko: [
      `${currentStop?.name || '이곳'}의 역사와 배경은 무엇인가요?`,
      '근처에서 꼭 맛봐야 할 로컬 음식이나 간식은 무엇인가요?',
      '방문 시 복장 규정이나 지켜야 할 예절이 있나요?',
      '가장 멋진 사진 촬영 포인트는 어디인가요?'
    ]
  };

  const samplePrompts = [...(language==='zh'?['下一站','剩余行程','预计结束时间']:['Next stop','Remaining itinerary','Estimated finish']),...(sampleQuestionsByLang[language] || sampleQuestionsByLang.en)];

  async function handleAsk(qText) {
    const query = (qText || question).trim();
    if (!query) return;

    setLoading(true);
    setError(null);
    setAnswer('');
    if (qText) setQuestion(qText);

    const knowledgeContext = currentStop?.placeId
      ? getGroundedKnowledgeText(currentStop.placeId, language)
      : '';

    const story = currentStop?.narration || currentStop?.shortIntro;
    const stopOverview = /what(?:'s| is) special|what should i know|tell me about (?:this|the) (?:place|stop)|apa yang (?:istimewa|menarik)/i.test(query)
      ? story : '';
    try {
      const routeAnswer=answerItineraryQuestion(query,plannedTourContext(tour,currentStop,language),language);
      if(routeAnswer){deliverAnswer(routeAnswer,'itinerary');return;}
      if (!hasLiveGuideApi) {
        // Production's Hosting rewrite serves HTML at /api/ask; do not make a fake API call.
        deliverAnswer(stopOverview || generateGroundedAnswer({
          question: query,
          placeName: currentStop?.name || '',
          stop: currentStop,
          knowledgeContext,
          language
        }), 'prepared');
        return;
      }
      const itinerary = Array.isArray(tour?.stops)
        ? tour.stops.slice(0, 30).map((s, i) => ({
            order: i + 1,
            title: s.name || s.title?.[language] || s.title?.en || s.attractionId || `Stop ${i + 1}`
          }))
        : [];
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: query,
          place: currentStop?.name || 'General Malaysia Tour',
          placeId: currentStop?.placeId || null,
          tourId: tour?.tourId || 'kl-putrajaya-melaka-day-tour',
          language,
          knowledgeContext,
          currentStop: currentStop?.name || null,
          itinerary,
          location: locationContext,
          history: historyRef.current.slice(-10),
          sessionId: sessionIdRef.current
        })
      });

      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = await res.json();
        if (data.answer) {
          const prepared = data.provider === 'local-fallback' || data.fallback === true || data.live === false;
          const responseText = (prepared && stopOverview) || data.answer;
          // A worker that has no provider key (or whose provider call failed)
          // answers from its own grounded knowledge. Label it as prepared notes
          // so the passenger never sees it presented as a live AI response.
          historyRef.current = [
            ...historyRef.current,
            { role: 'user', content: query },
            { role: 'assistant', content: responseText }
          ].slice(-12);
          deliverAnswer(responseText, prepared ? 'prepared' : 'server');
          return;
        }
      }
      throw new Error('API server fallback');
    } catch {
      // Reliable client-side grounded knowledge answer (covers offline/static hosting)
      deliverAnswer(stopOverview || generateGroundedAnswer({
        question: query,
        placeName: currentStop?.name || '',
        stop: currentStop,
        knowledgeContext,
        language
      }), 'prepared');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="modal-backdrop-shell" onClick={onClose}>
      <div className="ask-modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-sheet-dragger" />

        <div className="modal-sheet-header">
          <div className="header-info-group">
            <h2 className="modal-title">{t('askGuide')}</h2>
            <p className="modal-subtitle">
              {hasLiveGuideApi
                ? 'Explore this stop with our guide.'
                : 'Explore prepared guide notes. Live AI answers are not enabled yet.'}
            </p>
            {currentStop?.name && (
              <span className="location-context-tag">
                📍 {currentStop.name}
              </span>
            )}
          </div>
          <button type="button" className="btn-modal-close" onClick={onClose} aria-label="Close">
            <IconClose size={20} />
          </button>
        </div>

        {/* Suggested Question Chips */}
        <div className="suggested-questions-scroll">
          <span className="suggested-chips-heading">SUGGESTED QUESTIONS</span>
          <div className="chips-row">
            {samplePrompts.map((prompt, idx) => (
              <button
                key={idx}
                type="button"
                className="guide-question-chip"
                onClick={() => handleAsk(prompt)}
              >
                <span>{prompt}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Responses Display */}
        <div className="ask-chat-output-area">
          {loading && (
            <div className="guide-response-card loading">
              <span className="response-spinner" />
              <p>Consulting Malaysian cultural archives...</p>
            </div>
          )}

          {error && (
            <div className="guide-response-card error">
              <p>⚠️ {error}</p>
            </div>
          )}

          {answer && (
            <div className="guide-response-card success">
              <div className="guide-response-header">
                <span className="guide-badge-pill">{answerSource === 'itinerary' ? 'Published itinerary calculation (not live traffic)' : answerSource === 'prepared' ? 'Built-in guide notes (not live AI)' : 'Guide server response'}</span>
              </div>
              <p className="guide-answer-text" style={{whiteSpace:'pre-wrap'}}>{answer}</p>
              {answerSource === 'prepared' && (
                <p className="modal-sub">This is prepared tour information, not a live AI answer. Verify current hours, prices and visitor rules with the venue.</p>
              )}
              <div className="guide-answer-actions">
                <button
                  type="button"
                  className="guide-listen-btn"
                  onClick={() => (answerSpeaking ? stopAnswerAudio() : speakAnswerText(answer))}
                >
                  {answerSpeaking ? 'Stop audio' : 'Listen to answer'}
                </button>
                {voiceMode && (
                  <span className="modal-sub" data-testid="voice-mode-label">
                    {voiceMode === 'elevenlabs'
                      ? 'Voice: ElevenLabs (server-side)'
                      : 'Voice: browser speech (server fallback)'}
                  </span>
                )}
              </div>
            </div>
          )}
          {micState === 'unsupported' && (
            <p className="modal-sub" role="status">
              Microphone questions are not available in this browser. Type your question instead.
            </p>
          )}
        </div>

        {/* Question Input Field */}
        <form
          className="ask-input-form"
          onSubmit={(e) => {
            e.preventDefault();
            handleAsk();
          }}
        >
          <div className="ask-pill-input-box">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Ask a question..."
              className="ask-pill-text-input"
              disabled={loading}
              autoFocus
            />
            <button
              type="button"
              className="btn-mic-question"
              aria-label="Ask with microphone"
              aria-pressed={micState === 'listening'}
              onClick={micState === 'listening' ? stopMic : startMic}
            >
              {micState === 'listening' ? 'Listening…' : 'Mic'}
            </button>
            <button
              type="submit"
              disabled={loading || !question.trim()}
              className="btn-send-question"
              aria-label="Send question"
            >
              <IconSend size={18} />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
