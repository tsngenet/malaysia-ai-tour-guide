import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { signInAnonymously } from 'firebase/auth';
import { writeBatch, doc, getDocFromServer, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { auth, db } from './lib/firebase.js';
import './passenger.css';
import { PassengerRouteMap } from './PassengerRouteMap.jsx';
import { PassengerLive } from './PassengerLive.jsx';
import { AgencyInbox } from './AgencyInbox.jsx';

const PASSENGER_LANGS = [
  { code: 'en', label: 'English', ttsLang: 'en-MY' },
  { code: 'ms', label: 'Bahasa Melayu', ttsLang: 'ms-MY' },
  { code: 'zh', label: '中文 (普通话)', ttsLang: 'zh-CN' },
  { code: 'yue', label: '廣東話 (粵語)', ttsLang: 'zh-HK' }
];

const UI_COPY = {
  en: {
    stopOf: (a, b) => `Stop ${a} of ${b}`,
    listen: 'Listen to this stop',
    stopAudio: 'Stop audio',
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
    stopsSummary: 'Journey stops'
  },
  ms: {
    stopOf: (a, b) => `Hentian ${a} daripada ${b}`,
    listen: 'Dengar penerangan hentian',
    stopAudio: 'Henti audio',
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
    stopsSummary: 'Senarai hentian perjalanan'
  },
  zh: {
    stopOf: (a, b) => `第 ${a} 站 / 共 ${b} 站`,
    listen: '收听本站讲解',
    stopAudio: '停止播放',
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
    stopsSummary: '行程站点列表'
  },
  yue: {
    stopOf: (a, b) => `第 ${a} 站 / 共 ${b} 站`,
    listen: '聽呢一站講解',
    stopAudio: '停播語音',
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
    stopsSummary: '行程站點一覽'
  }
};

function pickLocalizedText(stop, fieldMapKey, fallbackKey, lang) {
  const map = stop?.[fieldMapKey];
  if (map && typeof map === 'object') {
    if (map[lang]) return map[lang];
    if (lang === 'yue' && map.zh) return map.zh;
    if (map.en) return map.en;
  }
  return stop?.[fallbackKey] || '';
}

function localOfflineGuideAnswer(question, stopTitle, stopStory, lang) {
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

function Live({ route, index, lang }) {
  const copy = UI_COPY[lang] || UI_COPY.en;
  const [position, setPosition] = useState(null);
  const [gpsStatus, setGpsStatus] = useState('idle');
  const [notice, setNotice] = useState('');
  const [speaking, setSpeaking] = useState(false);

  const [question, setQuestion] = useState('');
  const [answer, setAnswer] = useState('');
  const [asking, setAsking] = useState(false);
  const watchIdRef = useRef(null);

  const stop = route.stops[index];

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

  useEffect(() => {
    return () => {
      window.speechSynthesis?.cancel();
      if (watchIdRef.current !== null && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    window.speechSynthesis?.cancel();
    setSpeaking(false);
    setAnswer('');
  }, [index, lang]);

  if (!stop) return <p>Waiting for the driver.</p>;

  const stopTitle = pickLocalizedText(stop, 'titles', 'title', lang) || 'Stop';
  const stopStory = pickLocalizedText(stop, 'stories', 'story', lang);
  const point = stop.coordinates;

  let distance = null;
  if (position && point && Number.isFinite(point.lat) && Number.isFinite(point.lng)) {
    const rad = Math.PI / 180;
    const a =
      Math.sin(((point.lat - position.latitude) * rad) / 2) ** 2 +
      Math.cos(position.latitude * rad) *
        Math.cos(point.lat * rad) *
        Math.sin(((point.lng - position.longitude) * rad) / 2) ** 2;
    distance = 12742 * Math.asin(Math.sqrt(Math.min(1, a)));
  }

  function toggleSpeak() {
    if (!window.speechSynthesis || !stopStory) return;
    if (speaking) {
      window.speechSynthesis.cancel();
      setSpeaking(false);
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(stopStory);
    const langCfg = PASSENGER_LANGS.find((l) => l.code === lang);
    utterance.lang = langCfg?.ttsLang || 'en-MY';
    utterance.rate = 0.95;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  async function handleAsk(e) {
    e.preventDefault();
    const q = question.trim();
    if (!q) return;
    setAsking(true);
    try {
      if (!navigator.onLine) {
        setAnswer(localOfflineGuideAnswer(q, stopTitle, stopStory, lang));
        return;
      }
      const resp = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: q,
          place: stopTitle,
          language: lang,
          knowledgeContext: stopStory
        }),
        signal: AbortSignal.timeout(8000)
      });
      if (!resp.ok) throw new Error('Ask endpoint unavailable');
      const data = await resp.json();
      setAnswer(data.answer || localOfflineGuideAnswer(q, stopTitle, stopStory, lang));
    } catch {
      setAnswer(localOfflineGuideAnswer(q, stopTitle, stopStory, lang));
    } finally {
      setAsking(false);
    }
  }

  const localizedStops = route.stops.map((s) => ({
    ...s,
    title: pickLocalizedText(s, 'titles', 'title', lang) || s.title
  }));

  return (
    <>
      <p className="trip-meta">
        {route.title} · {copy.stopOf(index + 1, route.stops.length)}
      </p>
      <h1>{stopTitle}</h1>
      {stopStory && <p className="stop-story">{stopStory}</p>}

      <div className="action-row">
        {stopStory && typeof window !== 'undefined' && window.speechSynthesis && (
          <button type="button" onClick={toggleSpeak}>
            {speaking ? copy.stopAudio : copy.listen}
          </button>
        )}
        {point && gpsStatus !== 'active' && (
          <button type="button" className="secondary-btn" onClick={requestGps}>
            {gpsStatus === 'requesting' ? copy.gpsRequesting : copy.enableGps}
          </button>
        )}
      </div>

      {(distance !== null || notice || gpsStatus === 'active') && (
        <div className="gps-status-bar" role="status">
          <span>
            {distance !== null
              ? copy.away(distance.toFixed(1))
              : gpsStatus === 'active'
                ? copy.gpsActive
                : ''}
          </span>
          {notice && <span>{notice}</span>}
        </div>
      )}

      <PassengerRouteMap
        stops={localizedStops}
        index={index}
        userPosition={position}
        gpsStatus={gpsStatus}
        onRequestGps={requestGps}
      />

      <section className="ask-guide-card" aria-label={copy.askHeading}>
        <h2>{copy.askHeading}</h2>
        <form onSubmit={handleAsk}>
          <label htmlFor="ask-guide-input" className="trip-meta">
            {stopTitle}
          </label>
          <input
            id="ask-guide-input"
            type="text"
            maxLength={300}
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder={copy.askPlaceholder}
          />
          <button type="submit" disabled={asking || !question.trim()}>
            {asking ? copy.asking : copy.askBtn}
          </button>
        </form>
        {answer && (
          <div className="ask-answer-box" role="status" data-testid="ask-guide-answer">
            {answer}
          </div>
        )}
      </section>

      <details className="stops-details">
        <summary>{copy.stopsSummary}</summary>
        <ol>
          {localizedStops.map((s, i) => (
            <li key={i} className={i === index ? 'stop-active-item' : ''}>
              {s.title}
            </li>
          ))}
        </ol>
      </details>
    </>
  );
}

function Feedback({ trip, sid, uid, knownStops = [] }) {
  const draftKey = `maig_feedback_draft_${sid}_${uid}`;
  const [stars, rate] = useState('');
  const [journeyStars, rateJourney] = useState('');
  const [comment, edit] = useState(() => {
    try {
      return sessionStorage.getItem(draftKey) || '';
    } catch {
      return '';
    }
  });
  const [stopRatings, setStopRatings] = useState({});
  const [sent, done] = useState(false);
  const [recorded, setRecorded] = useState(null);
  const [busy, lock] = useState(false);
  const [message, say] = useState('');
  const ref = doc(db, 'departures', sid, 'ratings', uid);

  useEffect(() => {
    try {
      if (!sent && comment) sessionStorage.setItem(draftKey, comment);
      else if (!comment) sessionStorage.removeItem(draftKey);
    } catch {
      // ignore storage quota errors
    }
  }, [comment, draftKey, sent]);

  useEffect(() => {
    let alive = true;
    getDocFromServer(ref)
      .then((s) => {
        if (!alive) return;
        if (s.exists()) {
          done(true);
          setRecorded(s.data());
        } else {
          done(false);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [sid, uid]);

  const expired = Date.now() >= trip.ended.toMillis() + 7 * 86400000;

  async function submit(e) {
    e.preventDefault();
    lock(true);
    say('');
    try {
      const attractionFeedback = Object.entries(stopRatings)
        .filter(([, val]) => val?.rating || val?.note?.trim())
        .map(([idx, val]) => ({
          stopIndex: Number(idx),
          stopTitle: String(knownStops[Number(idx)]?.title || `Stop ${Number(idx) + 1}`).slice(0, 120),
          rating: val.rating ? Number(val.rating) : null,
          note: String(val.note || '').slice(0, 500)
        }));

      const value = {
        stars: Number(stars),
        comment,
        submitted: serverTimestamp(),
        ...(journeyStars ? { journeyStars: Number(journeyStars) } : {}),
        ...(attractionFeedback.length ? { attractionFeedback } : {})
      };

      const batch = writeBatch(db);
      batch.set(ref, value);
      if (trip.agencyId) {
        batch.set(doc(db, 'agencyFeedback', trip.agencyId, 'responses', `${sid}_${uid}`), {
          ...value,
          sessionId: sid,
          passenger: uid,
          driver: trip.driver
        });
      }
      await batch.commit();
      try {
        sessionStorage.removeItem(draftKey);
      } catch {
        // ignore
      }
      setRecorded({ stars: Number(stars), comment });
      done(true);
    } catch {
      say('Could not submit. Check your connection or reopen this link to check your response.');
    } finally {
      lock(false);
    }
  }

  return (
    <section className="feedback-card">
      <h1>Trip complete</h1>
      {sent ? (
        <>
          <p>Thank you. Your feedback has been recorded.</p>
          {(recorded?.comment || comment) && (
            <p style={{ whiteSpace: 'pre-wrap' }} data-testid="recorded-feedback-comment">
              {recorded?.comment ?? comment}
            </p>
          )}
        </>
      ) : expired ? (
        <p>The feedback window has closed.</p>
      ) : (
        <>
          <p>You have seven days to rate your driver and journey. Save this link and reopen it in this browser.</p>
          <button
            type="button"
            className="secondary-btn"
            onClick={() =>
              navigator.clipboard
                .writeText(location.href)
                .then(() => say('Feedback link copied.'))
                .catch(() => say('Bookmark this page to return later.'))
            }
          >
            Copy feedback link
          </button>
          {trip.form ? (
            <p>
              <a href={trip.form} target="_blank" rel="noreferrer">
                Open agency feedback form
              </a>
            </p>
          ) : (
            <form onSubmit={submit}>
              <label>
                How would you rate your driver?
                <select required value={stars} onChange={(e) => rate(e.target.value)}>
                  <option value="">Choose a driver rating</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} / 5
                    </option>
                  ))}
                </select>
              </label>

              <label>
                How would you rate the overall journey? (optional)
                <select value={journeyStars} onChange={(e) => rateJourney(e.target.value)}>
                  <option value="">Choose a journey rating</option>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n} / 5
                    </option>
                  ))}
                </select>
              </label>

              {knownStops.length > 0 && (
                <details className="stops-details">
                  <summary>Attraction feedback (optional)</summary>
                  <div className="attraction-feedback-list">
                    {knownStops.map((s, idx) => (
                      <div key={idx} className="attraction-feedback-item">
                        <strong>{s.title || `Stop ${idx + 1}`}</strong>
                        <label>
                          Rating
                          <select
                            value={stopRatings[idx]?.rating || ''}
                            onChange={(e) =>
                              setStopRatings((prev) => ({
                                ...prev,
                                [idx]: { ...prev[idx], rating: e.target.value }
                              }))
                            }
                          >
                            <option value="">Skip</option>
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                {n} / 5
                              </option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Note
                          <input
                            type="text"
                            maxLength={500}
                            value={stopRatings[idx]?.note || ''}
                            onChange={(e) =>
                              setStopRatings((prev) => ({
                                ...prev,
                                [idx]: { ...prev[idx], note: e.target.value }
                              }))
                            }
                            placeholder="Optional attraction comment"
                          />
                        </label>
                      </div>
                    ))}
                  </div>
                </details>
              )}

              <label>
                Comment (optional)
                <textarea maxLength={3000} value={comment} onChange={(e) => edit(e.target.value)} />
              </label>
              <p>{trip.agencyId ? trip.agency : 'MAIG operators'} receive your original rating and comment for this departure.</p>
              <button type="submit" disabled={busy}>
                Send feedback
              </button>
            </form>
          )}
        </>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}

const OFFLINE_STALE_LIMIT_MS = 2 * 60 * 1000;

function Passenger() {
  const [view, set] = useState({ status: 'Connecting to your trip' });
  const [lang, setLang] = useState('en');
  const lastStopsRef = useRef([]);

  useEffect(() => {
    let generation = 0;
    let unsubscribe = () => {};
    let interrupted = false;
    let checking = false;
    let offlineSince = null;
    let wasHidden = document.hidden;

    function clearToStatus(status) {
      window.speechSynthesis?.cancel();
      set({ status });
    }

    function handleOfflineOrHidden(reason) {
      if (offlineSince === null) offlineSince = Date.now();
      if (Date.now() - offlineSince >= OFFLINE_STALE_LIMIT_MS) {
        clearToStatus('Connection lost. Reopen when online to check your trip.');
        return;
      }
      set((prev) => (prev.status === 'live' ? { ...prev, reconnecting: reason } : { status: 'Waiting for connection' }));
    }

    async function connect(ev) {
      const evType = typeof ev === 'string' ? ev : ev?.type;
      const isReopen = evType === 'pageshow' || evType === 'hashchange' || evType === 'reopen';
      if (document.hidden) {
        wasHidden = true;
        return;
      }
      const turn = ++generation;
      unsubscribe();
      if (isReopen) {
        offlineSince = null;
        clearToStatus('Connecting to your trip');
      } else {
        set((prev) => (prev.status === 'live' ? { ...prev, reconnecting: 'Connecting to your trip…' } : { status: 'Connecting to your trip' }));
      }
      const current = () => turn === generation;
      if (!navigator.onLine) {
        handleOfflineOrHidden('Waiting for connection — showing last synced stop.');
        return;
      }
      try {
        const [path, query] = location.hash.slice(1).split('?');
        const [mode, key, expectedUid] = path.split('/');
        if (!['join', 'trip', 'van'].includes(mode) || !key) {
          clearToStatus('Ready for next trip');
          return;
        }
        await auth.authStateReady();
        const user = auth.currentUser || (await signInAnonymously(auth)).user;
        if (expectedUid && expectedUid !== user.uid) {
          clearToStatus('Open this personal link in the browser you used to join.');
          return;
        }
        let sid = key;
        let inviteToken = '';
        const van = mode === 'van' || query === 'display=van';
        if (mode === 'join') {
          inviteToken = key;
          try { sessionStorage.setItem(`maig_invite_${key}`, key); } catch { /* ignore */ }
          const inv = await getDocFromServer(doc(db, 'departureInvites', key));
          if (!inv.exists()) {
            if (current()) clearToStatus('Invitation unavailable or expired.');
            return;
          }
          const invData = inv.data();
          if (invData.expiresAt && typeof invData.expiresAt.toMillis === 'function' && Date.now() >= invData.expiresAt.toMillis()) {
            if (current()) clearToStatus('This invitation link has expired. Ask your driver for a new QR code.');
            return;
          }
          sid = invData.sessionId;
          try { sessionStorage.setItem(`maig_invite_session_${sid}`, inviteToken); } catch { /* ignore */ }
          const member = doc(db, 'departures', sid, 'members', user.uid);
          if (!(await getDocFromServer(member)).exists()) {
            if (invData.ended) {
              if (current()) clearToStatus(van ? 'Ready for next trip' : 'Trip ended');
              return;
            }
            await setDoc(member, { invite: key, joined: serverTimestamp() });
          }
          if (!current()) return;
          history.replaceState(null, '', '#' + (van ? 'van' : 'trip') + '/' + sid + '/' + user.uid);
        }
        if (!inviteToken) {
          try { inviteToken = sessionStorage.getItem(`maig_invite_session_${sid}`) || ''; } catch { inviteToken = ''; }
        }
        if (!current()) return;
        let routePromise;
        let seq = 0;
        unsubscribe = onSnapshot(
          doc(db, 'departures', sid),
          { includeMetadataChanges: true },
          async (snap) => {
            const version = ++seq;
            if (!current()) return;
            if (snap.metadata.fromCache) {
              routePromise = null;
              handleOfflineOrHidden('Reconnecting…');
              return;
            }
            offlineSince = null;
            const trip = snap.data();
            if (!trip || trip.status !== 'active') {
              routePromise = null;
              window.speechSynthesis?.cancel();
              set(
                trip?.status === 'ended' && !van
                  ? { status: 'ended', trip, sid, uid: user.uid, knownStops: lastStopsRef.current }
                  : { status: 'Ready for next trip' }
              );
              return;
            }
            try {
              routePromise ??= getDocFromServer(doc(db, 'departures', sid, 'route', 'snapshot')).then((s) => s.data());
              const route = await routePromise;
              if (route?.stops) {
                lastStopsRef.current = route.stops.map((s) => ({ title: s.title }));
                try {
                  localStorage.setItem(`maig_route_${sid}`, JSON.stringify({ route, savedAt: Date.now() }));
                  if (inviteToken) localStorage.setItem(`maig_invite_map_${inviteToken}`, JSON.stringify({ sid, savedAt: Date.now() }));
                } catch { /* storage full or disabled */ }
              }
              if (current() && version === seq && route) {
                set({ status: 'live', route, index: trip.index, reconnecting: '', sid, uid: user.uid, inviteToken });
              }
            } catch {
              routePromise = null;
              let cachedRoute = null;
              try {
                const saved = JSON.parse(localStorage.getItem(`maig_route_${sid}`) || 'null');
                if (saved?.route?.stops) cachedRoute = saved.route;
              } catch { cachedRoute = null; }
              if (current() && version === seq) {
                if (cachedRoute) set({ status: 'live', route: cachedRoute, index: trip.index ?? 0, reconnecting: 'Offline — showing saved itinerary', sid, uid: user.uid, inviteToken });
                else clearToStatus('Trip unavailable');
              }
            }
          },
          () => {
            if (current()) clearToStatus('Trip unavailable');
          }
        );
      } catch {
        if (!current()) return;
        let restored = false;
        try {
          let cachedSid = sid;
          if (mode === 'join') {
            const map = JSON.parse(localStorage.getItem(`maig_invite_map_${key}`) || 'null');
            if (map?.sid) cachedSid = map.sid;
          }
          const saved = JSON.parse(localStorage.getItem(`maig_route_${cachedSid}`) || 'null');
          if (saved?.route?.stops) {
            lastStopsRef.current = saved.route.stops.map((s) => ({ title: s.title }));
            set({ status: 'live', route: saved.route, index: 0, reconnecting: 'Offline — showing saved itinerary', sid: cachedSid, uid: user.uid, inviteToken });
            restored = true;
          }
        } catch { restored = false; }
        if (!restored) clearToStatus('Trip unavailable. Check your connection or ask your driver for the current QR code.');
      }
    }

    async function checkConnection() {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const response = await fetch('/passenger.html?connection', {
          method: 'HEAD',
          cache: 'no-store',
          signal: AbortSignal.timeout(5000)
        });
        if (!response.ok) throw Error('Offline');
        offlineSince = null;
        if (interrupted) {
          interrupted = false;
          connect('reopen');
        }
      } catch {
        interrupted = true;
        generation++;
        unsubscribe();
        handleOfflineOrHidden('Waiting for connection — showing last synced stop.');
      } finally {
        checking = false;
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) {
        wasHidden = true;
        return;
      }
      if (wasHidden) {
        wasHidden = false;
        connect('reopen');
      }
    };

    const onOnline = () => {
      offlineSince = null;
      connect('reopen');
    };

    const timer = setInterval(checkConnection, 15000);
    connect();
    const events = ['offline', 'hashchange', 'pageshow'];
    events.forEach((e) => window.addEventListener(e, connect));
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      clearInterval(timer);
      generation++;
      unsubscribe();
      events.forEach((e) => window.removeEventListener(e, connect));
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  return (
    <main>
      <header className="passenger-header">
        <span className="brand-title">Malaysia AI Interactive Guide (MAIG)</span>
        <select
          aria-label="Language"
          className="lang-select"
          value={lang}
          onChange={(e) => setLang(e.target.value)}
        >
          {PASSENGER_LANGS.map((l) => (
            <option key={l.code} value={l.code}>
              {l.label}
            </option>
          ))}
        </select>
      </header>
      {view.status === 'live' ? (
        <>
          {view.reconnecting && (
            <div className="map-offline-banner" role="status">
              {view.reconnecting}
            </div>
          )}
          <PassengerLive route={view.route} index={view.index} lang={lang} sid={view.sid} uid={view.uid} inviteToken={view.inviteToken} />
        </>
      ) : view.status === 'ended' ? (
        <Feedback {...view} />
      ) : (
        <h1 role="status">{view.status}</h1>
      )}
    </main>
  );
}

createRoot(document.getElementById('root')).render(location.hash === '#agency' ? <AgencyInbox /> : <Passenger />);
