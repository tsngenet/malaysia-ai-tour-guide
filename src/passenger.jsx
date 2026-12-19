import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import {guest,memberTrip} from './lib/backend.js';
import './passenger.css';
import { PassengerLive } from './PassengerLive.jsx';
import { AgencyInbox } from './AgencyInbox.jsx';

const PASSENGER_LANGS = [
  { code: 'en', label: 'English', ttsLang: 'en-MY' },
  { code: 'ms', label: 'Bahasa Melayu', ttsLang: 'ms-MY' },
  { code: 'zh', label: '中文 (普通话)', ttsLang: 'zh-CN' },
  { code: 'yue', label: '廣東話 (粵語)', ttsLang: 'zh-HK' }
];

function Feedback({secret, trip, sid, uid, knownStops = [] }) {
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


  useEffect(() => {
    try {
      if (!sent && comment) sessionStorage.setItem(draftKey, comment);
      else if (!comment) sessionStorage.removeItem(draftKey);
    } catch {
      // ignore storage quota errors
    }
  }, [comment, draftKey, sent]);

  useEffect(() => {
    if(trip.response){done(true);setRecorded(trip.response);}
  }, [sid, uid]);

  const expired = Date.now() >= Date.parse(trip.ended) + 7 * 86400000;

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

        ...(journeyStars ? { journeyStars: Number(journeyStars) } : {}),
        ...(attractionFeedback.length ? { attractionFeedback } : {})
      };

      await memberTrip(sid,secret,'feedback',value);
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
        const {sid,uid,secret}=await guest(mode,key,expectedUid);
        if(!current())return;
        const van=mode==='van'||query==='display=van';
        if(mode==='join')history.replaceState(null,'','#'+(van?'van':'trip')+'/'+sid+'/'+uid);
        const trip=await memberTrip(sid,secret);
        if(!current())return;
        if(trip.status!=='active') {
          window.speechSynthesis?.cancel();
          set(van?{status:'Ready for next trip'}:{status:'ended',trip,sid,uid,secret,knownStops:lastStopsRef.current});
          return;
        }
        const route=trip.route;
        lastStopsRef.current=route.stops.map(s=>({title:s.title}));
        offlineSince=null;
        set({status:'live',route,index:0,sid,uid,inviteToken:secret,reconnecting:'',onEnded:()=>current()&&connect('reopen')});
        const expiry=setTimeout(()=>current()&&connect('reopen'),Math.max(1000,Date.parse(trip.expires)-Date.now()+1000));
        unsubscribe=()=>clearTimeout(expiry);
      } catch {
        if(current())clearToStatus('Trip unavailable. Check your connection or ask your driver for the current QR code.');
      }
    }

    async function checkConnection() {
      if (document.hidden || checking) return;
      checking = true;
      try {
        const response = await fetch('/passenger?connection', {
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
    const events = ['offline', 'hashchange'];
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
          <PassengerLive key={view.sid} route={view.route} index={view.index} lang={lang} sid={view.sid} uid={view.uid} inviteToken={view.inviteToken} onEnded={view.onEnded} reconnecting={Boolean(view.reconnecting)} />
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
