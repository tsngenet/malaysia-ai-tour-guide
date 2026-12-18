/**
 * Speech Engine
 * Server-first narration (ElevenLabsOfficial via /api/speak, cached in the
 * narration library) with automatic browser Web Speech fallback. Keeps the
 * Listen / Pause / Resume / Replay / Stop interface and locale voice selection.
 */
import { SUPPORTED_LANGUAGES } from './i18n.js';
import { fetchServerSpeech } from './voice.js';

class SpeechEngine {
  constructor() {
    this.synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
    this.currentUtterance = null;
    this.audio = null;
    this.serverUrl = null;
    this.mode = 'browser';
    this.preferServer = import.meta.env?.VITE_PAID_VOICE_ENABLED === 'true';
    this.runId = 0;
    this.isPlaying = false;
    this.isPaused = false;
    this.lastText = '';
    this.lastLang = 'en';
    this.onStateChange = null;
  }

  isSupported() {
    if (this.preferServer && typeof fetch === 'function') return true;
    return Boolean(this.synth && typeof SpeechSynthesisUtterance !== 'undefined');
  }

  _notify(state) {
    if (this.onStateChange) this.onStateChange(state);
  }

  getBestVoiceForLang(langCode) {
    if (!this.synth) return null;
    const voices = this.synth.getVoices();
    const langConfig = SUPPORTED_LANGUAGES.find((l) => l.code === langCode);
    const targetTag = langConfig ? langConfig.ttsLang.toLowerCase() : 'en-us';
    let match = voices.find((v) => v.lang.toLowerCase() === targetTag);
    if (!match) {
      const prefix = targetTag.split('-')[0];
      match = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    }
    return match || null;
  }

  _speakBrowser(text, langCode) {
    this.mode = 'browser';
    if (!this.synth || typeof SpeechSynthesisUtterance === 'undefined' || !text) {
      this.isPlaying = false;
      this.isPaused = false;
      this._notify({ isPlaying: false, isPaused: false, mode: this.mode });
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = this.getBestVoiceForLang(langCode);
    if (voice) utterance.voice = voice;
    const langConfig = SUPPORTED_LANGUAGES.find((l) => l.code === langCode);
    utterance.lang = langConfig ? langConfig.ttsLang : 'en-US';
    utterance.rate = 0.95;
    utterance.pitch = 1.0;
    utterance.onstart = () => {
      this.isPlaying = true;
      this.isPaused = false;
      this._notify({ isPlaying: true, isPaused: false, mode: this.mode });
    };
    utterance.onpause = () => {
      this.isPaused = true;
      this._notify({ isPlaying: true, isPaused: true, mode: this.mode });
    };
    utterance.onresume = () => {
      this.isPaused = false;
      this._notify({ isPlaying: true, isPaused: false, mode: this.mode });
    };
    utterance.onend = () => {
      this.isPlaying = false;
      this.isPaused = false;
      this._notify({ isPlaying: false, isPaused: false, mode: this.mode });
    };
    utterance.onerror = (e) => {
      console.warn('SpeechSynthesis error:', e);
      this.isPlaying = false;
      this.isPaused = false;
      this._notify({ isPlaying: false, isPaused: false, error: e, mode: this.mode });
    };
    this.currentUtterance = utterance;
    this.synth.speak(utterance);
  }

  async speak(text, langCode = 'en') {
    if (!text) return;
    this.stop();
    this.lastText = text;
    this.lastLang = langCode;
    this.runId += 1;
    const run = this.runId;
    if (this.preferServer && typeof fetch === 'function') {
      this._notify({ isPlaying: false, isPaused: false, loading: true, mode: 'server' });
      const server = await fetchServerSpeech(text, langCode);
      if (run !== this.runId) {
        if (server?.url) URL.revokeObjectURL(server.url);
        return;
      }
      if (server?.url) {
        this.mode = 'elevenlabs';
        this.serverUrl = server.url;
        const audio = typeof Audio !== 'undefined' ? new Audio(server.url) : null;
        if (audio) {
          this.audio = audio;
          audio.onplay = () => {
            this.isPlaying = true;
            this.isPaused = false;
            this._notify({ isPlaying: true, isPaused: false, mode: this.mode });
          };
          audio.onpause = () => {
            this.isPaused = true;
            this._notify({ isPlaying: true, isPaused: true, mode: this.mode });
          };
          audio.onended = () => {
            this.isPlaying = false;
            this.isPaused = false;
            this._notify({ isPlaying: false, isPaused: false, mode: this.mode });
          };
          audio.onerror = () => {
            this._speakBrowser(text, langCode);
          };
          try {
            await audio.play();
            return;
          } catch {
            this.audio = null;
          }
        }
      }
    }
    if (run !== this.runId) return;
    this._speakBrowser(text, langCode);
  }

  pause() {
    if (this.audio && this.isPlaying && !this.isPaused) {
      this.audio.pause();
      this.isPaused = true;
      this._notify({ isPlaying: true, isPaused: true, mode: this.mode });
      return;
    }
    if (this.synth && this.isPlaying && !this.isPaused) {
      this.synth.pause();
      this.isPaused = true;
      this._notify({ isPlaying: true, isPaused: true, mode: this.mode });
    }
  }

  resume() {
    if (this.audio && this.isPaused) {
      this.audio.play().catch(() => {});
      this.isPaused = false;
      this._notify({ isPlaying: true, isPaused: false, mode: this.mode });
      return;
    }
    if (this.synth && this.isPaused) {
      this.synth.resume();
      this.isPaused = false;
      this._notify({ isPlaying: true, isPaused: false, mode: this.mode });
    }
  }

  replay() {
    if (this.lastText) this.speak(this.lastText, this.lastLang);
  }

  stop() {
    this.runId += 1;
    if (this.audio) {
      try { this.audio.pause(); } catch { /* ignore */ }
      this.audio = null;
    }
    if (this.serverUrl) {
      URL.revokeObjectURL(this.serverUrl);
      this.serverUrl = null;
    }
    if (this.synth) this.synth.cancel();
    this.currentUtterance = null;
    this.isPlaying = false;
    this.isPaused = false;
    this._notify({ isPlaying: false, isPaused: false, mode: this.mode });
  }
}

export const speechEngine = new SpeechEngine();
