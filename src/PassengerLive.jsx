import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {StopWeather} from './components/StopWeather.jsx';
import {orderedStops} from './lib/dayPlan.js';
import { PassengerRouteMap } from './PassengerRouteMap.jsx';
import {
  evaluateJourneyProgress,
  createArrivalState,
  JOURNEY_STATUS,
  ARRIVAL_EXIT_MARGIN_METRES
} from './lib/journeyEngine.js';
import { RECORDED_ONLY, recordedNarrationClip, tripMessageClips } from './lib/recordedNarration.js';
import {memberTrip} from './lib/backend.js';
import { subscribeDriverVehicle } from './lib/liveVehicle.js';
import { distanceMetersBetween, estimateEtaSeconds, formatEta, LIVE_STALE_MS, vehicleFreshness } from './lib/mapModel.js';
import {
  createSpeechRecognition,
  isSpeechRecognitionSupported,
  speakText,
  stopSpeaking,
  fetchServerSpeech
} from './lib/voice.js';

const LIVE_COPY = {
  en: {
    stopOf: (a, b) => `Stop ${a} of ${b}`,
    listen: 'Listen to this stop',
    stopAudio: 'Stop audio',
    pauseAudio: 'Pause narration',
    resumeAudio: 'Resume narration',
    replay: 'Replay',
    mute: 'Mute auto narration',
    unmute: 'Unmute auto narration',
    enableGps: 'Show my location & distance',
    gpsActive: 'GPS active',
    gpsRequesting: 'Requesting GPS…',
    gpsDenied: 'Location permission denied. Your driver still controls the current stop.',
    gpsUnavailable: 'Location unavailable. Your driver still controls the current stop.',
    away: (km) => `${km} km from current stop`,
    askHeading: 'Ask MAIG Guide',
    askPlaceholder: 'Ask about this stop, culture, dress code, or food…',
    askBtn: 'Ask',
    asking: 'Asking…',
    micAsk: 'Ask with microphone',
    listening: 'Listening…',
    micUnsupported: 'Microphone questions are not available in this browser. Type your question instead.',
    askAi: 'Ask AI',
    listenAnswer: 'Listen to answer',
    aiLabel: 'Live AI answer (HCNSEC)',
    localLabel: 'Offline / local reference — not live AI',
    elevenLabel: 'Voice: ElevenLabs (server-side)',
    browserVoiceLabel: 'Voice: browser speech (server fallback)',
    stopsSummary: 'Journey stops',
    mapTab: 'Map',
    stopTab: 'Stop',
    askTab: 'Ask AI',
    journeyTab: 'Journey',
    prevStop: 'Previous stop',
    nextStop: 'Next stop',
    approaching: 'Approaching next stop',
    arrivedAt: (title) => `Arrived at ${title}`,
    autoOn: 'Auto narration on',
    autoOff: 'Auto narration off'
  },
  ms: {
    stopOf: (a, b) => `Hentian ${a} daripada ${b}`,
    listen: 'Dengar penerangan hentian',
    stopAudio: 'Henti audio',
    pauseAudio: 'Jeda penerangan',
    resumeAudio: 'Sambung penerangan',
    replay: 'Main semula',
    mute: 'Senyapkan auto penerangan',
    unmute: 'Hidupkan auto penerangan',
    enableGps: 'Tunjuk lokasi & jarak saya',
    gpsActive: 'GPS aktif',
    gpsRequesting: 'Meminta lokasi GPS…',
    gpsDenied: 'Kebenaran lokasi ditolak. Pemandu anda masih mengawal hentian semasa.',
    gpsUnavailable: 'Lokasi tidak tersedia. Pemandu anda masih mengawal hentian semasa.',
    away: (km) => `${km} km dari hentian semasa`,
    askHeading: 'Tanya Panduan MAIG',
    askPlaceholder: 'Tanya tentang hentian ini, budaya, etika pakaian atau makanan…',
    askBtn: 'Tanya',
    asking: 'Menjawab…',
    micAsk: 'Tanya dengan mikrofon',
    listening: 'Mendengar…',
    micUnsupported: 'Soalan mikrofon tidak tersedia dalam pelayar ini. Taip soalan anda.',
    askAi: 'Tanya AI',
    listenAnswer: 'Dengar jawapan',
    aiLabel: 'Jawapan AI langsung (HCNSEC)',
    localLabel: 'Rujukan luar talian / tempatan — bukan AI langsung',
    elevenLabel: 'Suara: ElevenLabs (pelayan)',
    browserVoiceLabel: 'Suara: pelayar (sandaran pelayan)',
    stopsSummary: 'Senarai hentian perjalanan',
    mapTab: 'Peta',
    stopTab: 'Hentian',
    askTab: 'Tanya AI',
    journeyTab: 'Perjalanan',
    prevStop: 'Hentian sebelum',
    nextStop: 'Hentian seterusnya',
    approaching: 'Menghampiri hentian seterusnya',
    arrivedAt: (title) => `Tiba di ${title}`,
    autoOn: 'Auto penerangan aktif',
    autoOff: 'Auto penerangan dimatikan'
  },
  zh: {
    stopOf: (a, b) => `第 ${a} 站 / 共 ${b} 站`,
    listen: '收听本站讲解',
    stopAudio: '停止播放',
    pauseAudio: '暂停讲解',
    resumeAudio: '继续讲解',
    replay: '重播',
    mute: '关闭自动讲解',
    unmute: '开启自动讲解',
    enableGps: '显示我的位置与距离',
    gpsActive: 'GPS 已开启',
    gpsRequesting: '正在获取定位…',
    gpsDenied: '未授予位置权限。司机仍会同步更新当前站点。',
    gpsUnavailable: '暂无法获取位置。司机仍会同步更新当前站点。',
    away: (km) => `距离当前站点 ${km} 公里`,
    askHeading: '向 MAIG 导览提问',
    askPlaceholder: '询问此景点的历史、礼仪或周边美食…',
    askBtn: '提问',
    asking: '思考中…',
    micAsk: '用麦克风提问',
    listening: '正在聆听…',
    micUnsupported: '此浏览器不支持麦克风提问，请改用文字输入。',
    askAi: '问 AI',
    listenAnswer: '朗读回答',
    aiLabel: '实时 AI 回答（HCNSEC）',
    localLabel: '离线 / 本地参考资料 — 非实时 AI',
    elevenLabel: '语音：ElevenLabs（服务器端）',
    browserVoiceLabel: '语音：浏览器朗读（服务器回退）',
    stopsSummary: '行程站点列表',
    mapTab: '地图',
    stopTab: '站点',
    askTab: '问 AI',
    journeyTab: '行程',
    prevStop: '上一站',
    nextStop: '下一站',
    approaching: '即将到达下一站',
    arrivedAt: (title) => `已到达 ${title}`,
    autoOn: '自动讲解已开启',
    autoOff: '自动讲解已关闭'
  },
  yue: {
    stopOf: (a, b) => `第 ${a} 站 / 共 ${b} 站`,
    listen: '聽呢一站講解',
    stopAudio: '停播語音',
    pauseAudio: '暫停講解',
    resumeAudio: '繼續講解',
    replay: '重播',
    mute: '關閉自動講解',
    unmute: '開啟自動講解',
    enableGps: '顯示我嘅位置同距離',
    gpsActive: 'GPS 已開啟',
    gpsRequesting: '正在定位…',
    gpsDenied: '未開啟位置權限，司機仍然會同步更新當前站點。',
    gpsUnavailable: '暫時未能取得位置，司機仍然會同步更新當前站點。',
    away: (km) => `距離呢一站 ${km} 公里`,
    askHeading: '問 MAIG 導賞員',
    askPlaceholder: '問下呢個景點嘅歷史、衣著禮儀或者美食…',
    askBtn: '發問',
    asking: '解答緊…',
    micAsk: '用咪高峰發問',
    listening: '聽緊…',
    micUnsupported: '呢個瀏覽器唔支援咪高峰發問，請打字。',
    askAi: '問 AI',
    listenAnswer: '聽解答',
    aiLabel: '即時 AI 解答（HCNSEC）',
    localLabel: '離線 / 本地參考 — 唔係即時 AI',
    elevenLabel: '聲音：ElevenLabs（伺服器端）',
    browserVoiceLabel: '聲音：瀏覽器（伺服器後備）',
    stopsSummary: '行程站點一覽',
    mapTab: '地圖',
    stopTab: '站點',
    askTab: '問 AI',
    journeyTab: '行程',
    prevStop: '上一站',
    nextStop: '下一站',
    approaching: '就快到下一站',
    arrivedAt: (title) => `到達 ${title}`,
    autoOn: '自動講解開啟',
    autoOff: '自動講解關閉'
  }
};

function pickLocalizedField(stop, fieldMapKey, fallbackKey, lang) {
  const map = stop?.[fieldMapKey];
  if (map && typeof map === 'object') {
    if (map[lang]) return map[lang];
    if (lang === 'yue' && map.zh) return map.zh;
    if (map.en) return map.en;
  }
  return stop?.[fallbackKey] || '';
}

function localOfflineAnswer(question, stopTitle, stopStory, lang) {
  const base = stopStory
    ? `${stopTitle}: ${stopStory}`
    : `${stopTitle || 'This stop'} is part of your guided Malaysia AI Interactive Guide route.`;
  if (lang === 'ms') {
    return `${base} (Mod luar talian: sila semak dengan pemandu anda untuk maklumat terkini.)`;
  }
  if (lang === 'zh') {
    return `${base}（当前为离线参考摘要，具体开放时间或现场安排请向司机确认。）`;
  }
  if (lang === 'yue') {
    return `${base}（目前係離線參考資料，最新開放時間或安排請同司機確認。）`;
  }
  return `${base} (Offline reference summary; please confirm live hours or details with your driver.)`;
}

const RECORDING_COPY = {
  en: ['Play recording', 'No recording in this language. The stop stays text-only.', 'Recording unavailable. The stop story is still available.', 'Recorded narration'],
  ms: ['Mainkan rakaman', 'Tiada rakaman dalam bahasa ini. Hentian ini menggunakan teks sahaja.', 'Rakaman tidak tersedia. Cerita hentian masih ada.', 'Penerangan rakaman'],
  zh: ['播放录音', '此语言暂无录音。此站仅提供文字。', '录音暂不可用，仍可阅读景点介绍。', '录音讲解'],
  yue: ['播放錄音', '呢個語言暫時冇錄音，呢一站只顯示文字。', '暫時播唔到錄音，仍然可以睇景點介紹。', '錄音講解']
};

function engineStopId(stop, i) {
  return String(stop?.id ?? stop?.stopId ?? `stop-${i + 1}`);
}

export function PassengerLive({ route: original, index: initialIndex, lang, sid, uid, inviteToken = '', onEnded, reconnecting = false }) {
  const [revision,setRevision] = useState(null);
  const plan = revision?.sid === sid && revision?.plan?.order.length===original.stops.length ? revision.plan : null;
  const route = useMemo(()=>plan ? {...original,stops:orderedStops(original.stops,plan)} : original,[original,plan]);
  const index = plan?.index ?? initialIndex;
  const copy = LIVE_COPY[lang] || LIVE_COPY.en;
  const [position, setPosition] = useState(null);
  const [gpsStatus, setGpsStatus] = useState('idle');
  const [notice, setNotice] = useState('');
  const [speakingStop, setSpeakingStop] = useState(false);
  const [paused, setPaused] = useState(false);
  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [answerSource, setAnswerSource] = useState(null);
  const [asking, setAsking] = useState(false);
  const [micState, setMicState] = useState('idle');
  const [answerSpeaking, setAnswerSpeaking] = useState(false);
  const [voiceMode, setVoiceMode] = useState(null);
  const askHistoryRef = useRef([]);
  const planEpoch = useRef(0);
  const routeKey = plan ? [sid,plan.index,...plan.order].join('|') : null;
  const askSessionIdRef = useRef(`passenger-${String(sid || 'local')}-${Date.now().toString(36)}`);
  const [vehicle, setVehicle] = useState(null);
  const [vehicleError, setVehicleError] = useState(null);
  const [vehicleMeta, setVehicleMeta] = useState(null);
  const [expiredFixTs, setExpiredFixTs] = useState(null);
  const [localIndex, setLocalIndex] = useState(index);
  const [autoNarration, setAutoNarration] = useState(()=>{try{return !!sid && sessionStorage.getItem('maig-auto-'+sid)==='yes';}catch{return false;}});
  const [storyNeedsTap, setStoryNeedsTap] = useState(false);
  const [storyVoiceMode, setStoryVoiceMode] = useState(null);
  const [recordingUnavailable, setRecordingUnavailable] = useState(false);
  const [arrivalBanner, setArrivalBanner] = useState('');
  const [tab, setTab] = useState('map');
  const [askTargetIndex, setAskTargetIndex] = useState(null);

  const watchIdRef = useRef(null);
  const recognitionRef = useRef(null);
  const audioRef = useRef(null);
  const audioUrlRef = useRef(null);
  const storyAudioRef = useRef(null);
  const storyAudioUrlRef = useRef(null);
  const narrationRunRef = useRef(0);
  const usedMicRef = useRef(false);
  const arrivalStateRef = useRef(null);
  if (!arrivalStateRef.current) arrivalStateRef.current = createArrivalState();
  const automaticAttemptRef = useRef(new Set());
  const spokenRef = useRef(new Set());
  const retryStoryRef = useRef(null);
  const arrivedStopRef = useRef(null);
  const wasHereRef = useRef(false);
  const activeStopRef = useRef(null);
  const mapRef = useRef(null);
  const stopRef = useRef(null);
  const askRef = useRef(null);
  const journeyRef = useRef(null);

  const stopCount = route.stops?.length || 1;
  const effectiveIndex = Math.min(Math.max(index, localIndex), Math.max(0, stopCount - 1));
  const stop = route.stops?.[effectiveIndex] || route.stops?.[0];
  const recordedOnly = route.narrationMode === RECORDED_ONLY;
  const [recordingPlay, recordingMissing, recordingFailed, recordingLabel] = RECORDING_COPY[lang] || RECORDING_COPY.en;
  const selectedClip = recordedNarrationClip(route, stop, lang);
  const messages = tripMessageClips(route,lang);
  const [message,setMessage] = useState(null);
  const selectedRecordingRef = useRef(null);
  selectedRecordingRef.current = selectedClip?.key || null;
  const askIndex = askTargetIndex != null && askTargetIndex < stopCount ? askTargetIndex : effectiveIndex;
  const askStop = route.stops?.[askIndex] || stop;

  const engineStops = useMemo(
    () =>
      (route.stops || []).map((s, i) => ({
        stopId: engineStopId(s, i),
        title: pickLocalizedField(s, 'titles', 'title', 'en') || 'Stop',
        coordinates: s.coordinates || null,
        triggerRadiusMeters: s.triggerRadiusMeters || 500,
        narration: pickLocalizedField(s, 'stories', 'story', 'en') || ''
      })),
    [route.stops]
  );

  const currentDriver = vehicleFreshness(vehicle);
  const driverTimestamp = currentDriver.vehicle?.updatedAtMs;
  useEffect(() => {
    if (!Number.isFinite(driverTimestamp)) return undefined;
    const delay = driverTimestamp + LIVE_STALE_MS + 1 - Date.now();
    if (delay <= 0) { setExpiredFixTs(driverTimestamp); return undefined; }
    const timer = setTimeout(() => setExpiredFixTs(driverTimestamp), delay);
    return () => clearTimeout(timer);
  }, [driverTimestamp]);
  const driverUsable = expiredFixTs !== driverTimestamp && currentDriver.state === 'live' &&
    !currentDriver.weakSignal && driverTimestamp <= Date.now() + 5000 &&
    !reconnecting && !vehicleError && !vehicleMeta?.fromCache && !vehicleMeta?.reconnecting && !vehicleMeta?.ended;
  const driverFix = driverUsable ? currentDriver.vehicle : null;

  const progress = useMemo(
    () =>
      evaluateJourneyProgress({
        currentPos: sid
          ? (driverFix ? { lat: driverFix.lat, lng: driverFix.lng } : null)
          : (position ? { lat: position.latitude, lng: position.longitude } : null),
        stops: engineStops,
        currentIndex: effectiveIndex,
        visitedIds: new Set(),
        lang,
        arrivalState: arrivalStateRef.current
      }),
    [sid, driverFix?.lat, driverFix?.lng, position, engineStops, effectiveIndex, lang]
  );

  const requestGps = useCallback(() => {
    if (!navigator.geolocation) {
      setGpsStatus('unavailable');
      setNotice(copy.gpsUnavailable);
      return;
    }
    if (watchIdRef.current !== null) return;
    setGpsStatus('requesting');
    setNotice('');
    watchIdRef.current = navigator.geolocation.watchPosition(
      (p) => {
        setPosition(p.coords);
        setGpsStatus('active');
        setNotice('');
      },
      (err) => {
        const denied = err?.code === 1;
        setGpsStatus(denied ? 'denied' : 'unavailable');
        setNotice(denied ? copy.gpsDenied : copy.gpsUnavailable);
        if (watchIdRef.current !== null) {
          navigator.geolocation.clearWatch(watchIdRef.current);
          watchIdRef.current = null;
        }
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 }
    );
  }, [copy.gpsDenied, copy.gpsUnavailable]);

  // Driver's live vehicle for this session only (stops when the trip ends).
  useEffect(() => {
    if (!sid) return undefined;
    setVehicleError(null);
    setVehicleMeta(null);
    setVehicle(null);
    return subscribeDriverVehicle(sid, {
      token: inviteToken,
      onPlan: next => setRevision(last=>last?.sid===sid && last.plan.revision>=next.revision ? last : {sid,plan:next}),
      onVehicle: (data) => {
        setVehicle(data);
        setVehicleError(null);
      },
      onMeta: (meta) => {
        setVehicleMeta(meta);
        if (meta?.reconnecting || meta?.ended) setVehicle(null);
        if (meta?.ended) onEnded?.();
      },
      onError: () => {
        setVehicle(null);
        setVehicleError('unavailable');
      }
    });
  }, [sid,inviteToken,onEnded]);

  useEffect(()=>{
    if (!plan) return;
    planEpoch.current++;
    setAsking(false);
    usedMicRef.current=false;
    askHistoryRef.current=[];
    stopAnswerAudio();
    setLocalIndex(plan.index);
    setAskTargetIndex(null);
    setArrivalBanner('');
    setQuestion('');
    setAnswer('');
    setAnswerSource(null);
    stopStoryAudio();
  },[routeKey]);

  useEffect(() => {
    setLocalIndex((prev) => (index > prev ? index : prev));
  }, [index]);

  useEffect(() => {
    return () => {
      stopSpeaking();
      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {
          // ignore
        }
      }
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      narrationRunRef.current += 1;
      if (storyAudioRef.current) {
        try { storyAudioRef.current.pause(); } catch { /* ignore */ }
        storyAudioRef.current = null;
      }
      if (storyAudioUrlRef.current) {
        URL.revokeObjectURL(storyAudioUrlRef.current);
        storyAudioUrlRef.current = null;
      }
      try {
        recognitionRef.current?.abort?.();
      } catch {
        // ignore
      }
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    stopSpeaking();
    stopAnswerAudio();
    stopStoryAudio();
    setAnswer('');
    setAnswerSource(null);
    setVoiceMode(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);

  useEffect(() => {
    if (recordedOnly) stopStoryAudio();
    // A pending gesture or stale media event cannot cross stop/language/asset changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recordedOnly, selectedClip?.key, effectiveIndex]);

  arrivedStopRef.current = progress.currentStatus === JOURNEY_STATUS.HERE ? progress.currentStop?.stopId : null;

  // Track arrival separately from narration: only a successful start counts as playback.
  useEffect(() => {
    const info = progress.currentStop;
    if (!info) return;
    const stopId = info.stopId;
    if (activeStopRef.current !== stopId) {
      activeStopRef.current = stopId;
      wasHereRef.current = false;
    }
    const isHere = progress.currentStatus === JOURNEY_STATUS.HERE;
    const targetIdx = engineStops.findIndex((s) => s.stopId === stopId);
    const target = route.stops?.[targetIdx] || stop;
    const targetTitle = pickLocalizedField(target, 'titles', 'title', lang) || `Stop ${targetIdx + 1}`;
    const targetStory = pickLocalizedField(target, 'stories', 'story', lang);
    if (isHere) setArrivalBanner(copy.arrivedAt(targetTitle));
    const clip = recordedOnly ? recordedNarrationClip(route, target, lang) : null;
    const attemptKey = recordedOnly ? clip?.key : stopId;
    if(recordedOnly&&clip){try{if(sessionStorage.getItem('maig-played-'+sid+'-'+clip.key)==='yes')spokenRef.current.add(clip.key);}catch{}}
    if (isHere && autoNarration && (recordedOnly ? clip : targetStory) &&
      !spokenRef.current.has(attemptKey) && !automaticAttemptRef.current.has(attemptKey)) {
      automaticAttemptRef.current.add(attemptKey);
      if (recordedOnly) playRecordedStory(clip, { automatic: true, targetId: stopId });
      else speakStory(targetStory, { automatic: true, targetId: stopId });
    }
    if (!isHere && info.distanceMeters === null) setArrivalBanner('');
    const immediateRadius = Math.min(150, (info.triggerRadiusMeters || 500) * 0.4);
    if (
      wasHereRef.current &&
      !isHere &&
      info.distanceMeters !== null &&
      info.distanceMeters > immediateRadius + ARRIVAL_EXIT_MARGIN_METRES
    ) {
      setArrivalBanner('');
      setLocalIndex((prev) =>
        effectiveIndex + 1 < stopCount ? Math.max(prev, effectiveIndex + 1) : prev
      );
    }
    if (info.distanceMeters !== null) wasHereRef.current = isHere;
  }, [progress, autoNarration, lang, effectiveIndex, route, engineStops, stopCount, stop, copy, recordedOnly]);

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
    stopStoryAudio();
    stopAnswerAudio();
    setAnswerSpeaking(true);
    const epoch = planEpoch.current;
    const server = await fetchServerSpeech(text, lang);
    if (epoch!==planEpoch.current) {
      if (server?.url) URL.revokeObjectURL(server.url);
      return;
    }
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
        speakText(text, lang, { onEnd: () => setAnswerSpeaking(false) });
      };
      try {
        await audio.play();
      } catch {
        setAnswerSpeaking(false);
        setVoiceMode('browser');
        speakText(text, lang, { onEnd: () => setAnswerSpeaking(false) });
      }
      return;
    }
    setVoiceMode('browser');
    const ok = speakText(text, lang, { onEnd: () => setAnswerSpeaking(false) });
    if (!ok) {
      setAnswerSpeaking(false);
      setVoiceMode(null);
    }
  }

  if (!stop) return <p>Waiting for the driver.</p>;

  const stopTitle = pickLocalizedField(stop, 'titles', 'title', lang) || 'Stop';
  const stopStory = pickLocalizedField(stop, 'stories', 'story', lang);
  const askTitle = pickLocalizedField(askStop, 'titles', 'title', lang) || stopTitle;
  const askStory = pickLocalizedField(askStop, 'stories', 'story', lang) || stopStory;
  const stopId = engineStopId(stop, effectiveIndex);
  const point = stop.coordinates;

  let distance = null;
  if (position && point) {
    const meters = distanceMetersBetween({ lat: position.latitude, lng: position.longitude }, point);
    if (meters !== null) distance = meters / 1000;
  }
  const etaSeconds = distance !== null
    ? estimateEtaSeconds({ distanceMeters: distance * 1000, speedMps: Number(vehicle?.speed) || 0 })
    : null;
  const etaLabel = etaSeconds !== null ? formatEta(etaSeconds) : '';

  function stopStoryAudio() {
    narrationRunRef.current += 1;
    setMessage(null);
    stopSpeaking();
    if (storyAudioRef.current) {
      try { storyAudioRef.current.pause(); } catch { /* ignore */ }
      storyAudioRef.current = null;
    }
    if (storyAudioUrlRef.current) {
      URL.revokeObjectURL(storyAudioUrlRef.current);
      storyAudioUrlRef.current = null;
    }
    retryStoryRef.current = null;
    setStoryNeedsTap(false);
    setStoryVoiceMode(null);
    setRecordingUnavailable(false);
    setSpeakingStop(false);
    setPaused(false);
  }

  async function playRecordedStory(clip, { automatic = false, targetId = stopId } = {}) {
    if (!clip || (clip.name ? !messages.some(m=>m.key===clip.key) : selectedRecordingRef.current !== clip.key)) return;
    stopAnswerAudio();
    stopStoryAudio();
    const run = narrationRunRef.current;
    const current = () => run === narrationRunRef.current && (clip.name || selectedRecordingRef.current === clip.key);
    if (clip.name) setMessage(clip.name);
    let path=clip.path;
    if(route.privateAudio){
      try {
        const filename=path.split('/').pop();
        const data=await memberTrip(sid,inviteToken,'clip',{filename});
        if(!current())return;
        if(!data)throw Error('Missing recording');
        const bytes=Uint8Array.from(atob(data),c=>c.charCodeAt(0));
        const mime={mp3:'audio/mpeg',m4a:'audio/mp4',wav:'audio/wav',ogg:'audio/ogg',webm:'audio/webm'};
        storyAudioUrlRef.current=path=URL.createObjectURL(new Blob([bytes],{type:mime[filename.split('.').pop()]}));
      }catch{if(current()){setMessage(null);setRecordingUnavailable(true);}return;}
    }
    const audio = new Audio(path);
    storyAudioRef.current = audio;
    const finished = () => {
      if (!current()) return;
      setMessage(null);
      setSpeakingStop(false);
      setPaused(false);
    };
    const fail = () => {
      if (!current()) return;
      retryStoryRef.current = null;
      setStoryNeedsTap(false);
      setRecordingUnavailable(true);
      finished();
    };
    audio.onplaying = () => {
      if (!current()) return;
      if (!clip.name) {
        spokenRef.current.add(clip.key);
        try{sessionStorage.setItem('maig-played-'+sid+'-'+clip.key,'yes');}catch{}
      }
      retryStoryRef.current = null;
      setStoryNeedsTap(false);
      setRecordingUnavailable(false);
      setStoryVoiceMode('recorded');
      setSpeakingStop(true);
    };
    audio.onended = finished;
    audio.onerror = fail;
    const play = (manual) => {
      if (!current() || (!manual && automatic && arrivedStopRef.current !== targetId)) return;
      audio.play().catch((error) => {
        if (!current()) return;
        if (error?.name !== 'NotAllowedError') { fail(); return; }
        retryStoryRef.current = { targetId, key: clip.key, callback: () => {setMessage(clip.name || null); play(true);} };
        setStoryNeedsTap(true);
        finished();
      });
    };
    play(!automatic);
  }

  async function speakStory(text, { automatic = false, targetId = stopId } = {}) {
    if (!text) return;
    stopAnswerAudio();
    stopStoryAudio();
    const run = narrationRunRef.current;
    const isCurrent = () => run === narrationRunRef.current;
    const stillArrived = () => !automatic || arrivedStopRef.current === targetId;
    const started = (mode) => {
      if (!isCurrent()) return;
      spokenRef.current.add(targetId);
      retryStoryRef.current = null;
      setStoryNeedsTap(false);
      setStoryVoiceMode(mode);
      setSpeakingStop(true);
    };
    const finished = () => {
      if (!isCurrent()) return;
      setSpeakingStop(false);
      setPaused(false);
    };
    const retry = (callback) => {
      if (!isCurrent()) return;
      retryStoryRef.current = { targetId, callback };
      setStoryNeedsTap(true);
      finished();
    };
    const fallbackBrowser = (manual = false) => {
      if (!isCurrent() || (!manual && !stillArrived())) return;
      // Browser speech is labelled separately and is not proof of provider playback.
      const ok = speakText(text, lang, {
        onStart: () => started('browser'),
        onEnd: finished,
        onError: () => retry(() => fallbackBrowser(true))
      });
      if (!ok) retry(() => fallbackBrowser(true));
    };

    const server = await fetchServerSpeech(text, lang);
    if (!isCurrent() || !stillArrived()) {
      if (server?.url) URL.revokeObjectURL(server.url);
      return;
    }
    if (!server) {
      fallbackBrowser();
      return;
    }
    storyAudioUrlRef.current = server.url;
    const audio = new Audio(server.url);
    storyAudioRef.current = audio;
    const cleanupAudio = () => {
      if (storyAudioRef.current === audio) storyAudioRef.current = null;
      if (storyAudioUrlRef.current === server.url) {
        URL.revokeObjectURL(server.url);
        storyAudioUrlRef.current = null;
      }
    };
    audio.onended = () => { cleanupAudio(); finished(); };
    const play = async (manual = false) => {
      if (!isCurrent() || (!manual && !stillArrived())) {
        cleanupAudio();
        return;
      }
      try {
        await audio.play();
        started(server.provider === 'elevenlabsofficial' ? 'elevenlabs' : 'provider');
      } catch (error) {
        if (!isCurrent()) return;
        if (error?.name === 'NotAllowedError') {
          // Reuse the same response on a real gesture; don't fetch or charge twice.
          retry(() => play(true));
          return;
        }
        cleanupAudio();
        fallbackBrowser(manual);
      }
    };
    await play();
  }

  function speakCurrentStory() {
    if (recordedOnly) { playRecordedStory(selectedClip); return; }
    if (!stopStory) return;
    speakStory(stopStory);
  }

  function toggleStopSpeak() {
    if (message) { speakCurrentStory(); return; }
    if (speakingStop && !paused) {
      if (storyAudioRef.current) storyAudioRef.current.pause();
      else window.speechSynthesis?.pause();
      setPaused(true);
      return;
    }
    if (speakingStop && paused) {
      if (storyAudioRef.current) storyAudioRef.current.play().catch(() => {
        if (recordedOnly) playRecordedStory(selectedClip);
        else setPaused(false);
      });
      else window.speechSynthesis?.resume();
      setPaused(false);
      return;
    }
    speakCurrentStory();
  }

  function toggleAutoNarration() {
    if (autoNarration) {
      const attemptKey = recordedOnly ? selectedClip?.key : stopId;
      if (!spokenRef.current.has(attemptKey)) automaticAttemptRef.current.delete(attemptKey);
      stopStoryAudio();
    }
    try{if(sid)sessionStorage.setItem('maig-auto-'+sid,!autoNarration?'yes':'no');}catch{}
    setAutoNarration(!autoNarration);
  }

  function replayNarration() {
    const pending = retryStoryRef.current;
    if (pending?.targetId === stopId && (!recordedOnly || pending.key === selectedClip?.key || messages.some(m=>m.key===pending.key))) {
      pending.callback();
      return;
    }
    speakCurrentStory();
  }

  function manualGo(nextIndex) {
    const clamped = Math.min(Math.max(nextIndex, 0), stopCount - 1);
    setLocalIndex(clamped);
    setAskTargetIndex(null);setAnswer('');askHistoryRef.current=[];
    setArrivalBanner('');
    setTab('map');
    mapRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function selectTab(next) {
    setTab(next);
    const refs = { map: mapRef, stop: stopRef, ask: askRef, journey: journeyRef };
    refs[next]?.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function askAboutStop(mapStop) {
    const title = pickLocalizedField(mapStop, 'titles', 'title', lang) || mapStop.title || '';
    const idx = (route.stops || []).findIndex((s, i) => engineStopId(s, i) === String(mapStop.id));
    if(idx!==askIndex){planEpoch.current++;setAsking(false);setAnswer('');askHistoryRef.current=[];}
    if (idx >= 0) setAskTargetIndex(idx);
    setQuestion(`What should I know about ${title}?`);
    setTab('ask');
    requestAnimationFrame(() => {
      askRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      document.getElementById('ask-guide-input')?.focus();
    });
  }

  async function askQuestion(rawQuestion) {
    const q = (rawQuestion ?? question).trim();
    if (!q) return;
    const epoch=planEpoch.current;
    setAsking(true);
    setAnswer('');
    setAnswerSource(null);
    stopAnswerAudio();
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const offlineAnswer = localOfflineAnswer(q, askTitle, askStory, lang);
        setAnswer(offlineAnswer);
        setAnswerSource('local');
        askHistoryRef.current = [...askHistoryRef.current, { role: 'user', content: q }, { role: 'assistant', content: offlineAnswer }].slice(-12);
        return;
      }
      const itinerary = (route.stops || []).map((s, i) => ({
        order: i + 1,
        title: pickLocalizedField(s, 'titles', 'title', lang) || s.title || `Stop ${i + 1}`,
        current: i === askIndex
      }));
      const resp = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          place: askTitle,
          language: lang,
          knowledgeContext: askStory,
          currentStop: askTitle,
          itinerary,
          journeyStopIndex: askIndex,
          journeyStopCount: stopCount,
          location: null,
          history: askHistoryRef.current.slice(-10),
          departure:sid, credential:inviteToken, stopId:askStop.id,
          sessionId: askSessionIdRef.current
        }),
        signal: AbortSignal.timeout(15000)
      });
      if (!resp.ok) throw new Error('Ask endpoint unavailable');
      const contentType = resp.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) throw new Error('Ask endpoint unavailable');
      const data = await resp.json();
      if (epoch!==planEpoch.current) return;
      const localFallback = data.provider === 'local-fallback' || data.fallback === true || !data.answer;
      const finalAnswer = data.answer || localOfflineAnswer(q, askTitle, askStory, lang);
      setAnswer(finalAnswer);
      setAnswerSource(localFallback ? 'local' : 'ai');
      askHistoryRef.current = [...askHistoryRef.current, { role: 'user', content: q }, { role: 'assistant', content: finalAnswer }].slice(-12);
      if (usedMicRef.current) {
        usedMicRef.current = false;
        speakAnswerText(finalAnswer);
      }
    } catch {
      if (epoch!==planEpoch.current) return;
      const fallbackText = localOfflineAnswer(q, askTitle, askStory, lang);
      setAnswer(fallbackText);
      setAnswerSource('local');
      askHistoryRef.current = [...askHistoryRef.current, { role: 'user', content: q }, { role: 'assistant', content: fallbackText }].slice(-12);
    } finally {
      if (epoch===planEpoch.current) setAsking(false);
    }
  }

  function handleAsk(e) {
    e.preventDefault();
    askQuestion();
  }

  function startMic() {
    if (!isSpeechRecognitionSupported()) {
      setMicState('unsupported');
      return;
    }
    try {
      const rec = createSpeechRecognition(lang, {
        onResult: (transcript) => {
          setQuestion(transcript);
          usedMicRef.current = true;
          askQuestion(transcript);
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

  const localizedStops = (route.stops || []).map((s, i) => ({
    ...s,
    id: engineStopId(s, i),
    title: pickLocalizedField(s, 'titles', 'title', lang) || s.title || `Stop ${i + 1}`
  }));
  const approaching = progress.currentStatus === JOURNEY_STATUS.APPROACHING;

  const tabs = [
    { id: 'map', label: copy.mapTab },
    { id: 'stop', label: copy.stopTab },
    { id: 'ask', label: copy.askTab },
    { id: 'journey', label: copy.journeyTab }
  ];

  return (
    <>
      <p className="trip-meta">
        {route.title} · {copy.stopOf(effectiveIndex + 1, route.stops.length)}
      </p>
      <nav className="passenger-tabs" aria-label="Journey views">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`passenger-tab${tab === t.id ? ' is-active' : ''}`}
            aria-current={tab === t.id ? 'true' : undefined}
            onClick={() => selectTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      <section ref={mapRef} id="journey-map-panel" className="journey-panel" aria-label="Interactive journey map">
        {arrivalBanner && (
          <div className="arrival-banner" role="status" data-testid="arrival-banner">
            {arrivalBanner}
          </div>
        )}
        {storyNeedsTap && retryStoryRef.current?.targetId === stopId && (
          <button type="button" data-testid="arrival-play-recovery" className="secondary-btn" onClick={replayNarration}>{recordedOnly ? recordingPlay : copy.replay}</button>
        )}
        {storyVoiceMode && (
          <p className="trip-meta" data-testid="story-audio-source">
            {storyVoiceMode === 'recorded' ? recordingLabel : storyVoiceMode === 'elevenlabs' ? copy.elevenLabel :
              storyVoiceMode === 'browser' ? copy.browserVoiceLabel : 'Server audio'}
          </p>
        )}
        {approaching && !arrivalBanner && (
          <div className="approaching-banner" role="status" data-testid="approaching-banner">
            {copy.approaching}
          </div>
        )}
        <PassengerRouteMap
          stops={localizedStops}
          index={effectiveIndex}
          userPosition={position}
          gpsStatus={gpsStatus}
          onRequestGps={requestGps}
          vehicle={vehicle}
          vehicleError={vehicleError}
          onAskAi={askAboutStop}
          language={lang}
        />
      </section>

      <section ref={stopRef} id="journey-stop-panel" className="stop-panel">
        <h1>{stopTitle}</h1>
        {plan?.revision>0 && <small role="status">{lang==='ms'?'Jadual dikemas kini oleh pemandu':'Itinerary updated by your driver'}</small>}
        <StopWeather point={point} destination={stop.destination} lang={lang} minutes={stop.durationMinutes}/>
        {stopStory && <p className="stop-story">{stopStory}</p>}
        {recordedOnly && (!selectedClip || recordingUnavailable) && (
          <p className="trip-meta" data-testid="recorded-narration-text-only">
            {recordingUnavailable ? recordingFailed : recordingMissing}
          </p>
        )}

        {messages.length > 0 && <div className="action-row" aria-label="Cantonese trip messages" role="group">
          {messages.map(clip=><button type="button" className="secondary-btn" key={clip.key}
            aria-pressed={message === clip.name}
            onClick={()=>message === clip.name ? stopStoryAudio() : playRecordedStory(clip)}>
            {message === clip.name ? 'Stop · ' : '▶ '}{clip.name}
          </button>)}
        </div>}
        <div className="action-row">
          {(recordedOnly ? selectedClip : stopStory) && (
            <button type="button" onClick={toggleStopSpeak}>
              {speakingStop && !message
                ? paused
                  ? copy.resumeAudio
                  : copy.pauseAudio
                : recordedOnly ? recordingPlay : copy.listen}
            </button>
          )}
          {(recordedOnly ? selectedClip : stopStory) && (
            <button type="button" className="secondary-btn" onClick={replayNarration}>
              {copy.replay}
            </button>
          )}
          <button
            type="button"
            className="secondary-btn"
            aria-pressed={!autoNarration}
            onClick={toggleAutoNarration}
          >
            {autoNarration ? copy.mute : copy.unmute}
          </button>
          {point && gpsStatus !== 'active' && (
            <button type="button" className="secondary-btn" onClick={requestGps}>
              {gpsStatus === 'requesting' ? copy.gpsRequesting : copy.enableGps}
            </button>
          )}
        </div>

        <div className="manual-nav-row">
          <button
            type="button"
            className="secondary-btn"
            disabled={effectiveIndex === 0}
            onClick={() => manualGo(effectiveIndex - 1)}
          >
            {copy.prevStop}
          </button>
          <button
            type="button"
            className="secondary-btn"
            disabled={effectiveIndex + 1 >= stopCount}
            onClick={() => manualGo(effectiveIndex + 1)}
          >
            {copy.nextStop}
          </button>
        </div>

        {(distance !== null || notice || gpsStatus === 'active') && (
          <div className="gps-status-bar" role="status">
            <span>
              {distance !== null
                ? `${copy.away(distance.toFixed(1))}${etaLabel ? ` · ${etaLabel}` : ''}`
                : gpsStatus === 'active'
                  ? copy.gpsActive
                  : ''}
            </span>
            {notice && <span>{notice}</span>}
          </div>
        )}
      </section>

      <section ref={askRef} id="journey-ask-panel" className="ask-guide-card" aria-label={copy.askHeading}>
        <h2>{copy.askHeading}</h2>
        <form onSubmit={handleAsk}>
          <label htmlFor="ask-guide-input" className="trip-meta">
            {askTitle}
          </label>
          <div className="ask-input-row">
            <input
              id="ask-guide-input"
              type="text"
              maxLength={300}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={copy.askPlaceholder}
            />
            {!recordedOnly && <button
              type="button"
              className="mic-btn"
              aria-label={copy.micAsk}
              aria-pressed={micState === 'listening'}
              onClick={micState === 'listening' ? stopMic : startMic}
            >
              {micState === 'listening' ? copy.listening : 'Mic'}
            </button>}
          </div>
          {micState === 'unsupported' && (
            <p className="answer-note" role="status">
              {copy.micUnsupported}
            </p>
          )}
          <button type="submit" disabled={asking || !question.trim()}>
            {asking ? copy.asking : copy.askBtn}
          </button>
        </form>
        {answer && (
          <div className="ask-answer-box" role="status" data-testid="ask-guide-answer">
            <span
              className={`answer-source-badge answer-source-badge--${answerSource || 'local'}`}
              data-testid="answer-source-label"
            >
              {answerSource === 'ai' ? copy.aiLabel : copy.localLabel}
            </span>
            <p>{answer}</p>
            {!recordedOnly && <div className="answer-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() =>
                  answerSpeaking ? stopAnswerAudio() : speakAnswerText(answer)
                }
              >
                {answerSpeaking ? copy.stopAudio : copy.listenAnswer}
              </button>
              {voiceMode && (
                <span className="answer-note" data-testid="voice-mode-label">
                  {voiceMode === 'elevenlabs' ? copy.elevenLabel : copy.browserVoiceLabel}
                </span>
              )}
            </div>}
          </div>
        )}
      </section>

      <section ref={journeyRef} id="journey-stops-panel">
        <details className="stops-details">
          <summary>{copy.stopsSummary}</summary>
          <ol>
            {localizedStops.map((s, i) => (
              <li key={s.id} className={i === effectiveIndex ? 'stop-active-item' : ''}>
                <button type="button" className="stop-list-btn" onClick={() => manualGo(i)}>
                  {i + 1}. {s.title}{s.durationMinutes ? ' · '+s.durationMinutes+' min' : ''}
                </button>
              </li>
            ))}
          </ol>
        </details>
      </section>
    </>
  );
}
