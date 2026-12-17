/**
 * Live vehicle sharing for a departure session.
 *
 * Each driver session owns exactly one live document:
 *   departures/{sessionId}/live/vehicle
 * Passengers can read it only while the session is active and only if they
 * are members of that session; drivers can write it only while active.
 * Stopping the watcher and ending the session removes the vehicle from every
 * passenger map immediately.
 */
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase.js';

export const VEHICLE_DOC_ID = 'vehicle';
export const DRIVER_PUBLISH_MIN_INTERVAL_MS = 4000;
export const DRIVER_PUBLISH_MIN_MOVE_METRES = 6;

function distanceMetres(a, b) {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLng = (b.lng - a.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/**
 * Publishes the driver's position to the active session document.
 * Returns a stop() function that clears the geolocation watch immediately.
 */
export function startDriverLocationPublisher({ sessionId, driverUid, onError } = {}) {
  if (!sessionId || !driverUid) return () => {};
  if (typeof navigator === 'undefined' || !navigator.geolocation) return () => {};

  const ref = doc(db, 'departures', sessionId, 'live', VEHICLE_DOC_ID);
  let lastSentAt = 0;
  let lastSent = null;
  let stopped = false;
  let pendingTimer = null;
  let watchId = null;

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
          if (!stopped) send({ ...coords });
        }, DRIVER_PUBLISH_MIN_INTERVAL_MS - waited);
      }
      return;
    }
    lastSentAt = now;
    lastSent = coord;
    const payload = {
      lat: coord.lat,
      lng: coord.lng,
      heading: Number.isFinite(coords.heading) && coords.heading >= 0 ? coords.heading : 0,
      accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : 0,
      speed: Number.isFinite(coords.speed) && coords.speed >= 0 ? coords.speed : 0,
      updatedAt: serverTimestamp(),
      driver: driverUid
    };
    setDoc(ref, payload, { merge: true }).catch((err) => {
      if (!stopped) onError?.(err);
    });
  }

  function stop() {
    stopped = true;
    if (pendingTimer !== null) {
      clearTimeout(pendingTimer);
      pendingTimer = null;
    }
    if (watchId !== null && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
  }

  try {
    watchId = navigator.geolocation.watchPosition(
      (position) => send(position.coords),
      (err) => onError?.(err),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 }
    );
  } catch (err) {
    onError?.(err);
  }

  return stop;
}

/**
 * Subscribes a passenger map to the driver's live fix for one session.
 * Errors (permission denied after trip end, offline) are reported and the
 * caller clears the vehicle marker.
 */
export function subscribeDriverVehicle(sessionId, { onVehicle, onError, onMeta } = {}) {
  if (!sessionId) return () => {};
  const ref = doc(db, 'departures', sessionId, 'live', VEHICLE_DOC_ID);
  return onSnapshot(
    ref,
    { includeMetadataChanges: true },
    (snap) => {
      onMeta?.({ fromCache: snap.metadata?.fromCache === true });
      onVehicle?.(snap.exists() ? snap.data() : null);
    },
    (err) => onError?.(err)
  );
}
