/**
 * Live vehicle sharing for a departure session.
 *
 * Transport selection:
 * - When VITE_LIVE_WS_URL (or an explicit wsBaseUrl) is configured, driver
 *   positions flow through the Cloudflare Durable Object WebSocket worker
 *   (workers/live-session) with reconnect/resume and server-authoritative state.
 * - Otherwise the existing Firestore document transport is used unchanged:
 *   departures/{sessionId}/live/vehicle with security rules enforcing that
 *   only the session driver writes and only members read while active.
 * Ending a trip stops publishing and clears the vehicle from every map.
 */
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase.js';
import { createLiveSocket } from './liveSocket.js';

export const VEHICLE_DOC_ID = 'vehicle';
export const DRIVER_PUBLISH_MIN_INTERVAL_MS = 4000;
export const DRIVER_PUBLISH_MIN_MOVE_METRES = 6;

export function getLiveWsBaseUrl() {
  try {
    return import.meta.env?.VITE_LIVE_WS_URL || '';
  } catch {
    return '';
  }
}

function distanceMetres(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

function driverTokenStorageKey(sessionId) {
  return `maig_live_driver_token_${sessionId}`;
}

export function getDriverToken(sessionId) {
  try {
    const existing = sessionStorage.getItem(driverTokenStorageKey(sessionId));
    if (existing) return existing;
    const created = crypto.randomUUID();
    sessionStorage.setItem(driverTokenStorageKey(sessionId), created);
    return created;
  } catch {
    return crypto.randomUUID();
  }
}

export async function ensureLiveWorkerSession({ wsBaseUrl, sessionId, driverUid, inviteToken, visitMinutes, currentIndex, fetchImpl = fetch }) {
  const base = String(wsBaseUrl || '').replace(/\/+$/, '');
  const driverToken = getDriverToken(sessionId);
  const resp = await fetchImpl(`${base}/session/${encodeURIComponent(sessionId)}/create`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId, driverId: driverUid, driverToken, inviteToken, visitMinutes, currentIndex })
  });
  if (!resp.ok) throw new Error(`Live session worker rejected session (${resp.status})`);
  return { driverToken, inviteToken };
}

export async function endLiveWorkerSession({ wsBaseUrl, sessionId, driverToken, fetchImpl = fetch }) {
  const base = String(wsBaseUrl || '').replace(/\/+$/, '');
  const token = driverToken || getDriverToken(sessionId);
  const resp = await fetchImpl(`${base}/session/${encodeURIComponent(sessionId)}/end`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ driverToken: token })
  });
  return resp.ok;
}

function toWsVehicleMessage(coords) {
  return {
    lat: coords.latitude,
    lng: coords.longitude,
    heading: Number.isFinite(coords.heading) && coords.heading >= 0 ? coords.heading : 0,
    accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : 0,
    speed: Number.isFinite(coords.speed) && coords.speed >= 0 ? coords.speed : 0
  };
}

/**
 * Publishes the driver's position to the active session.
 * Returns a stop() function that clears the geolocation watch and closes any socket.
 */
export function startDriverLocationPublisher({ sessionId, driverUid, inviteToken = '', wsBaseUrl = getLiveWsBaseUrl(), visitMinutes, currentIndex, onPlan, onChannel, onError } = {}) {
  if (!sessionId || !driverUid) return () => {};
  if (typeof navigator === 'undefined') return () => {};

  const ref = doc(db, 'departures', sessionId, 'live', VEHICLE_DOC_ID);
  let lastSentAt = 0;
  let lastSent = null;
  let stopped = false;
  let pendingTimer = null;
  let watchId = null;
  let channel = null;
  const useWs = Boolean(wsBaseUrl);

  function publishFirestore(payload) {
    setDoc(ref, payload, { merge: true }).catch((err) => {
      if (!stopped) onError?.(err);
    });
  }

  function send(coords) {
    if (stopped) return;
    const now = Date.now();
    const coord = { lat: coords.latitude, lng: coords.longitude };
    const moved = lastSent ? distanceMetres(lastSent, coord) : Infinity;
    const waited = now - lastSentAt;
    if (lastSentAt && moved < DRIVER_PUBLISH_MIN_MOVE_METRES && waited < 15000) return;
    if (waited < DRIVER_PUBLISH_MIN_INTERVAL_MS) {
      if (pendingTimer === null) {
        pendingTimer = setTimeout(() => {
          pendingTimer = null;
          if (!stopped) send(coords);
        }, DRIVER_PUBLISH_MIN_INTERVAL_MS - waited);
      }
      return;
    }
    lastSentAt = now;
    lastSent = coord;
    if (useWs) {
      channel?.send('vehicle', toWsVehicleMessage(coords));
      return;
    }
    publishFirestore({
      lat: coord.lat,
      lng: coord.lng,
      heading: Number.isFinite(coords.heading) && coords.heading >= 0 ? coords.heading : 0,
      accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : 0,
      speed: Number.isFinite(coords.speed) && coords.speed >= 0 ? coords.speed : 0,
      updatedAt: serverTimestamp(),
      driver: driverUid
    });
  }

  if (wsBaseUrl && inviteToken && typeof fetch === 'function' && typeof WebSocket !== 'undefined') {
    ensureLiveWorkerSession({ wsBaseUrl, sessionId, driverUid, inviteToken, visitMinutes, currentIndex })
      .then(({ driverToken }) => {
        if (stopped) return;
        channel = createLiveSocket({
          baseUrl: wsBaseUrl,
          sessionId,
          role: 'driver',
          token: driverToken,
          onState: state => {
            if (!stopped && state.status === 'active' && state.plan) {
              onChannel?.(channel);
              onPlan?.(state.plan);
            }
          },
          onMessage: message => {
            if (message.type === 'error' && message.replyTo?.startsWith('plan-')) {
              onError?.(new Error('Plan change rejected. Check the current stops before editing again.'));
              channel?.send('snapshot');
            }
          },
          onStatus: ({status}) => {
            if (!stopped && ['error','reconnecting','closed'].includes(status)) onChannel?.(null);
          }
        });
      })
      .catch((err) => {
        if (!stopped) onError?.(err);
      });
  }

  function stop() {
    stopped = true;
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (channel) {
      channel.close();
      channel = null;
    }
    if (watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
  }

  try {
    if (navigator.geolocation) watchId = navigator.geolocation.watchPosition(
      (position) => send(position.coords),
      (err) => { if (!stopped) onError?.(err); },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  } catch (err) {
    onError?.(err);
  }

  return stop;
}

function wsVehicleToDoc(msg) {
  return {
    lat: msg.lat,
    lng: msg.lng,
    heading: msg.heading ?? 0,
    accuracy: msg.accuracy ?? null,
    speed: msg.speed ?? null,
    updatedAtMs: msg.ts ?? msg.at ?? Date.now(),
    driver: msg.driverId ?? null,
    transport: 'ws'
  };
}

/**
 * Subscribes a passenger map to the driver's live fix for one session.
 * Uses the Durable Object WebSocket when wsBaseUrl + invite token are given,
 * otherwise the Firestore document subscription.
 */
export function subscribeDriverVehicle(sessionId, { token = '', wsBaseUrl = getLiveWsBaseUrl(), onVehicle, onError, onMeta, onPlan } = {}) {
  if (!sessionId) return () => {};
  if (wsBaseUrl && token && typeof WebSocket !== 'undefined') {
    const channel = createLiveSocket({
      baseUrl: wsBaseUrl,
      sessionId,
      role: 'passenger',
      token,
      onVehicle: (msg) => {
        onVehicle?.(wsVehicleToDoc(msg));
      },
      onState: (state) => {
        if (state.status === 'ended') {
          onVehicle?.(null);
          return;
        }
        if (state.plan) onPlan?.(state.plan);
        if (state.vehicle) onVehicle?.(wsVehicleToDoc({ ...state.vehicle, ts: state.vehicle.at }));
      },
      onEnded: () => {
        onVehicle?.(null);
        onMeta?.({ transport: 'ws', ended: true });
      },
      onStatus: (status) => {
        if (status.status === 'reconnecting') {
          onMeta?.({ transport: 'ws', reconnecting: true, attempt: status.attempt });
        } else if (status.status === 'connected') {
          onMeta?.({ transport: 'ws', reconnecting: false });
        } else if (status.status === 'error') {
          onError?.(new Error('live socket error'));
        }
      }
    });
    return () => channel.close();
  }
  if (wsBaseUrl) {
    onError?.(new Error('Live channel unavailable'));
    return () => {};
  }
  return subscribeFirestoreVehicle(sessionId, onVehicle, onError, onMeta);
}

function subscribeFirestoreVehicle(sessionId, onVehicle, onError, onMeta) {
  const ref = doc(db, 'departures', sessionId, 'live', VEHICLE_DOC_ID);
  return onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      onMeta?.({ transport: 'firestore', fromCache: snap.metadata?.fromCache === true });
      onVehicle?.(snap.exists() ? snap.data() : null);
    },
    (err) => onError?.(err)
  );
}
