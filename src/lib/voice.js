/**
 * Voice helpers shared by the main app and the QR passenger journey.
 *
 * - Microphone questions use the browser SpeechRecognition API when present.
 * - Spoken answers prefer the browser's free speechSynthesis voice. When the
 *   server-side ElevenLabs integration (/api/speak) is configured the caller
 *   may opt into it; otherwise the browser voice is used and labelled as such.
 *   Provider keys never reach the browser.
 */

const TTS_LANG = {
  en: 'en-MY',
  ms: 'ms-MY',
  zh: 'zh-CN',
  yue: 'zh-HK'
};

export function ttsLangFor(language) {
  return TTS_LANG[language] || TTS_LANG.en;
}

export function isSpeechRecognitionSupported() {
  return typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function createSpeechRecognition(language, { onResult, onError, onEnd } = {}) {
  if (!isSpeechRecognitionSupported()) return null;
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const recognition = new Recognition();
  recognition.lang = ttsLangFor(language);
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.continuous = false;
  recognition.onresult = (event) => {
    const transcript = event?.results?.[0]?.[0]?.transcript || '';
    if (transcript) onResult?.(transcript);
  };
  recognition.onerror = (event) => onError?.(event?.error || 'speech-error');
  recognition.onend = () => onEnd?.();
  return recognition;
}

export function speakText(text, language = 'en', { onEnd, onStart, onError, rate = 0.95 } = {}) {
  if (typeof window === 'undefined' || !text) return false;
  if (!window.speechSynthesis || typeof SpeechSynthesisUtterance === 'undefined') return false;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = ttsLangFor(language);
  utterance.rate = rate;
  utterance.onstart = () => onStart?.();
  utterance.onend = () => onEnd?.();
  utterance.onerror = (event) => { onError?.(event); onEnd?.(); };
  window.speechSynthesis.speak(utterance);
  return true;
}

export function stopSpeaking() {
  if (typeof window !== 'undefined' && window.speechSynthesis) window.speechSynthesis.cancel();
}

/**
 * Server-side ElevenLabs proxy client. Only called when explicitly requested;
 * returns null when the server reports the provider is not configured so the
 * caller can fall back to the browser voice with a visible label.
 */
export async function fetchServerSpeech(text, language = 'en', signal, { voiceId = '', engine = '' } = {}) {
  if (import.meta.env?.VITE_PAID_VOICE_ENABLED !== 'true') return null;
  if (typeof fetch !== 'function' || !text) return null;
  const controller = signal ? null : new AbortController();
  const timer = controller ? setTimeout(() => controller.abort(), 25000) : null;
  try {
    const res = await fetch('/api/speak', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, language, ...(voiceId ? { voiceId } : {}), ...(engine ? { engine } : {}) }),
      signal: signal || controller.signal
    });
    if (!res.ok) return null;
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('audio')) return null;
    const blob = await res.blob();
    if (!blob.size) return null;
    return {
      url: URL.createObjectURL(blob),
      provider: res.headers.get('x-voice-provider') || null,
      cache: res.headers.get('x-narration-cache') || 'miss'
    };
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
