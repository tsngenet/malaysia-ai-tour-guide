import { matchChester, tripMessages } from './lib/chesterPack.js';
import { recordedDepartureFields, stableRecordedStopId } from './lib/recordedNarration.js';
import { APPROVED_RECORDED_DEPARTURES } from './data/approvedRecordedDepartures.js';
import React, { useEffect, useState } from 'react';
import { DayPlanEditor } from './components/DayPlanEditor.jsx';
import { visitMinutes } from './lib/dayPlan.js';
import QRCode from 'qrcode';
import { driverTrip } from './lib/backend.js';
import { serializePublishedTourStops } from './lib/tourSerialization.js';
import { ATTRACTIONS } from './data/attractions.js';
import { startDriverLocationPublisher, endLiveWorkerSession, getLiveWsBaseUrl } from './lib/liveVehicle.js';

const EMPTY_PACK = [];
export function DepartureControl({ tour, uid, chester = EMPTY_PACK }) {
  const [pointer, setPointer] = useState(null);
  const [form, setForm] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [qr, setQr] = useState('');
  const [clips, setClips] = useState({});
  const [attachment, setAttachment] = useState(null);
  useEffect(() => setAttachment(null), [chester, tour.tourId]);
  const matches = matchChester(tour.stops, chester);
  const messages = tripMessages(chester, matches);
  const count = matches.filter((t, i) => t && !clips[attachmentKey(tour.stops[i])]?.yue).length;
  const attach = !!count && attachment?.pack === chester && attachment?.id === tour.tourId;
  const [language, setLanguage] = useState('en');
  const [ready, setReady] = useState(false);
  const [plan, setPlan] = useState(null),
    [pending, setPending] = useState(false),
    [channel, setChannel] = useState(null);
  const liveSessionId = pointer?.sessionId;
  const snapshot = pointer?.route;
  const wsBaseUrl = getLiveWsBaseUrl();
  useEffect(() => {
    let current = true;
    if (uid)
      driverTrip('active')
        .then((value) => {
          if (current) {
            setPointer(value);
            setReady(true);
          }
        })
        .catch((e) => {
          if (current) setError(e.message);
        });
    return () => {
      current = false;
    };
  }, [uid]);
  useEffect(() => {
    setPlan(null);
    setChannel(null);
    setPending(false);
    if (!liveSessionId) return;
    const expiry = setTimeout(
      () => setPointer(null),
      Math.max(1000, Date.parse(pointer.expires) - Date.now() + 1000),
    );
    const stop = startDriverLocationPublisher({
      sessionId: liveSessionId,
      driverUid: uid,
      wsBaseUrl,
      onChannel: setChannel,
      onPlan: (next) => {
        setPlan(next);
        setPending(false);
      },
      onError: (e) => setError(e.message || 'Live connection unavailable.'),
    });
    return () => {
      clearTimeout(expiry);
      stop();
    };
  }, [liveSessionId, uid, wsBaseUrl]);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => {
      setPending(false);
      setError('Update unconfirmed. Check the live plan before trying again.');
      channel?.send('snapshot');
    }, 10000);
    return () => clearTimeout(timer);
  }, [pending, channel]);
  function sendPlan(draft) {
    setError('');
    if (!channel?.send('plan', { id: 'plan-' + crypto.randomUUID(), plan: draft })) {
      setError('Offline. Changes have not been shared.');
      return;
    }
    setPending(true);
  }
  const link = pointer && location.origin + '/passenger#join/' + pointer.invite;
  useEffect(() => {
    let current = true;
    setQr('');
    if (link)
      QRCode.toDataURL(link)
        .then((v) => {
          if (current) setQr(v);
        })
        .catch((e) => setError(e.message));
    return () => {
      current = false;
    };
  }, [link]);
  async function act(fn) {
    setError('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  async function start() {
    if (!uid) throw Error('Sign in as the driver to start a trip.');
    const url = form.trim();
    if (url && new URL(url).protocol !== 'https:') throw Error('Use an HTTPS agency form link.');
    const approved =
      tour.tourId && Object.hasOwn(APPROVED_RECORDED_DEPARTURES, tour.tourId)
        ? APPROVED_RECORDED_DEPARTURES[tour.tourId]
        : tour;
    const stops = serializePublishedTourStops(tour.stops).map((stop, index) => {
      const stableId = stableRecordedStopId(tour.stops[index]) || crypto.randomUUID();
      const place = ATTRACTIONS[stop.attractionId] || {};
      const titles = {
        en: stop.title?.en || stop.poiRef?.name?.en || place.name?.en || 'Stop',
        ms: stop.title?.ms || stop.poiRef?.name?.ms || place.name?.ms || '',
        zh: stop.title?.zh || stop.poiRef?.name?.zh || place.name?.zh || '',
        yue: stop.title?.yue || stop.poiRef?.name?.yue || place.name?.yue || '',
      };
      const stories = {
        en: stop.customNarration?.en || stop.poiRef?.summary?.en || place.narration?.en || '',
        ms: stop.customNarration?.ms || stop.poiRef?.summary?.ms || place.narration?.ms || '',
        zh: stop.customNarration?.zh || stop.poiRef?.summary?.zh || place.narration?.zh || '',
        yue: stop.customNarration?.yue || stop.poiRef?.summary?.yue || place.narration?.yue || '',
      };
      return {
        id: 'stop-' + (index + 1),
        durationMinutes: visitMinutes(stop.durationMinutes),
        triggerRadiusMeters: stop.triggerRadiusMeters || place.triggerRadiusMeters || 500,
        destination: place.destination || null,
        ...(stableId ? { recordingStopId: stableId } : {}),
        title: titles.en,
        story: stories.en,
        titles,
        stories,
        coordinates: stop.coordinates || place.coordinates || null,
      };
    });
    if (!stops.length) throw Error('Add a stop first.');
    const media = {},
      recordedNarration = {};
    let bytes = 0;
    async function encode(file) {
      const ext = file.name.split('.').pop().toLowerCase();
      if (!['mp3', 'wav', 'm4a', 'webm', 'ogg'].includes(ext) || file.size > 3 * 1024 ** 2 || !file.size)
        throw Error('Choose an audio file up to 3 MB.');
      bytes += file.size;
      if (bytes > 8 * 1024 ** 2) throw Error('Keep the combined recordings under 8 MB per trip.');
      const name = crypto.randomUUID() + '.' + ext;
      media[name] = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result.split(',')[1]);
        reader.onerror = () => reject(Error('Unable to read recording.'));
        reader.readAsDataURL(file);
      });
      return '/narration/' + name;
    }
    for (const [i, stop] of stops.entries()) {
      const files = { ...clips[attachmentKey(tour.stops[i])] };
      if (attach && matches[i]) files.yue ??= matches[i].clip;
      for (const [lang, file] of Object.entries(files)) {
        if (file) (recordedNarration[stop.recordingStopId] ??= {})[lang] = await encode(file);
      }
    }
    const fields = recordedDepartureFields(
      Object.keys(media).length ? { narrationMode: 'recorded-only', recordedNarration } : approved,
      stops,
    );
    if (
      Object.keys(media).length &&
      Object.values(fields.recordedNarration).flatMap(Object.values).length !== Object.keys(media).length
    )
      throw Error('Each recorded stop needs a unique identity. Remove duplicate stops before starting.');
    const announcements = {};
    if (attach) {
      for (const m of messages) announcements[m.name] = { yue: await encode(m.clip) };
    }
    const route = {
      ...(attach ? { announcements, welcomeStopId: stops[0].recordingStopId } : {}),
      title: tour.title?.en || 'Your journey',
      stops,
      ...fields,
      privateAudio: !!Object.keys(media).length,
    };
    setPointer(await driverTrip('start', null, { route, form: url, clips: media }));
    setClips({});
    setAttachment(null);
  }
  function attachmentKey(stop) {
    return JSON.stringify([
      stop.stopId,
      stop.attractionId,
      stop.title?.en,
      stop.coordinates,
      stop.poiRef?.poiId,
    ]);
  }
  if (!uid) return null;
  return (
    <section className="departure-panel" id="passenger-departure">
      <h3>Passenger departure</h3>
      {pointer ? (
        <>
          <p>
            {snapshot.title} · Stop {(plan?.index ?? 0) + 1} of {snapshot.stops.length}
          </p>
          {qr && <img width="208" height="208" alt="Scan to join this departure" src={qr} />}
          <p>
            <a href={link} target="_blank" rel="noreferrer">
              Open passenger invitation
            </a>
          </p>
          {plan && snapshot.stops.length === plan.order.length && (
            <DayPlanEditor
              key={liveSessionId + '-' + plan.revision}
              stops={snapshot.stops}
              plan={plan}
              busy={busy || pending || !channel}
              onSend={sendPlan}
            />
          )}
          <p role="status">
            {!channel
              ? 'Waiting for live plan…'
              : pending
                ? 'Sharing changes…'
                : plan?.revision
                  ? 'Live plan updated · revision ' + plan.revision + '.'
                  : 'Connected to live plan.'}
          </p>
          <button
            className="btn-secondary"
            type="button"
            disabled={busy}
            onClick={() =>
              act(async () => {
                await endLiveWorkerSession({ wsBaseUrl, sessionId: liveSessionId });
                setPointer(null);
              })
            }
          >
            End trip
          </button>
          <p>
            <a href={link + '?display=van'} target="_blank" rel="noreferrer">
              Open shared van display
            </a>
          </p>
        </>
      ) : (
        <>
          <p>
            Start with the stops above. Keep the planner open to share your GPS. Only share the live QR with
            your passengers.
          </p>
          {!!chester.length &&
            (count ? (
              <label className="kl-attach">
                <input
                  type="checkbox"
                  checked={attach}
                  disabled={busy}
                  onChange={(e) => {
                    setAttachment(e.target.checked ? { pack: chester, id: tour.tourId } : null);
                    if (e.target.checked) setLanguage('yue');
                  }}
                />
                Attach Chester · {count} Cantonese arrivals and {messages.length} trip messages
              </label>
            ) : (
              <p>No available Chester matches. Manual recordings take priority.</p>
            ))}
          <details>
            <summary>Arrival recordings (optional)</summary>
            <p>
              Choose your own audio for this trip. Passengers can enable playback on arrival. With recordings
              attached, other stops and languages show text only.
            </p>
            <label>
              Recording language
              <select value={language} onChange={(e) => setLanguage(e.target.value)}>
                <option value="en">English</option>
                <option value="ms">Malay</option>
                <option value="yue">Cantonese</option>
                <option value="zh">Mandarin</option>
              </select>
            </label>
            <small>MP3, M4A, WAV, OGG or WebM · 3 MB each · 8 MB total</small>
            {tour.stops.map((stop, i) => {
              const key = attachmentKey(stop),
                file = clips[key]?.[language];
              return (
                <label key={key + language}>
                  {i + 1}.{' '}
                  {stop.title?.en ||
                    stop.poiRef?.name?.en ||
                    ATTRACTIONS[stop.attractionId]?.name?.en ||
                    'Stop'}
                  <input
                    type="file"
                    accept=".mp3,.wav,.ogg,.webm,.m4a"
                    disabled={busy}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      setClips((prev) => ({ ...prev, [key]: { ...prev[key], [language]: f } }));
                    }}
                  />
                  {attach && language === 'yue' && !file && matches[i] && (
                    <small>Chester · {matches[i].name}</small>
                  )}
                  {file && <small>Selected · {file.name}</small>}
                </label>
              );
            })}
          </details>
          <label>
            Agency feedback form (optional)
            <input type="url" value={form} onChange={(e) => setForm(e.target.value)} placeholder="https://" />
          </label>
          <button
            className="btn-primary"
            type="button"
            disabled={!ready || busy || !tour.stops.length}
            onClick={() => act(start)}
          >
            {busy ? 'Starting…' : 'Start passenger trip'}
          </button>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
