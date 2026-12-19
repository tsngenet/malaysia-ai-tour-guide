import { createLiveSocket } from './liveSocket.js';
import { accessToken } from './backend.js';
export const getLiveWsBaseUrl = () =>
  import.meta.env.VITE_LIVE_WS_URL || 'https://maig-live-staging.tsngen.workers.dev';
export async function endLiveWorkerSession({ wsBaseUrl, sessionId }) {
  const response = await fetch(wsBaseUrl + '/session/' + sessionId + '/end', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + (await accessToken()) },
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok || !(await response.json()).ended)
    throw Error('Trip end not confirmed. Reconnect and retry.');
}

export function startDriverLocationPublisher({ sessionId, wsBaseUrl, onChannel, onPlan, onError }) {
  let watch,
    timer,
    last = 0,
    latest,
    closed = false;
  const channel = createLiveSocket({
    baseUrl: wsBaseUrl,
    sessionId,
    role: 'driver',
    token: accessToken,
    onState: (state) => {
      if (state.status === 'active' && state.plan) {
        onChannel(channel);
        onPlan(state.plan);
      }
    },
    onStatus: ({ status }) => {
      if (status !== 'connected') onChannel(null);
      if (status === 'error') onError(Error('Live channel unavailable. Reconnecting…'));
    },
    onMessage: (m) => {
      if (m.type === 'error' && m.replyTo?.startsWith('plan-')) {
        onError(Error('Plan changed. Check the latest stops before sharing.'));
        channel.send('snapshot');
      }
    },
  });
  function send() {
    timer = null;
    if (closed || !latest) return;
    const { coords: c, timestamp: fixTime } = latest;
    latest = null;
    last = Date.now();
    channel.send('vehicle', {
      lat: c.latitude,
      lng: c.longitude,
      heading: c.heading,
      speed: c.speed,
      accuracy: c.accuracy,
      fixTime,
    });
  }
  if (navigator.geolocation)
    watch = navigator.geolocation.watchPosition(
      (position) => {
        latest = position;
        if (!timer) timer = setTimeout(send, Math.max(0, 4000 - (Date.now() - last)));
      },
      () => onError(Error('Location unavailable. You can still update the stops.')),
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 },
    );
  return () => {
    closed = true;
    clearTimeout(timer);
    channel.close();
    if (watch != null) navigator.geolocation.clearWatch(watch);
  };
}
export function subscribeDriverVehicle(sessionId, { token, onVehicle, onError, onMeta, onPlan }) {
  if (!sessionId || !token) return;
  const channel = createLiveSocket({
    baseUrl: getLiveWsBaseUrl(),
    sessionId,
    role: 'passenger',
    token,
    onVehicle: (msg) => onVehicle({ ...msg, updatedAtMs: msg.at ?? msg.ts }),
    onState: (state) => {
      if (state.plan) onPlan(state.plan);
    },
    onEnded: () => {
      onVehicle(null);
      onMeta({ ended: true });
    },
    onStatus: ({ status }) => {
      onMeta({ reconnecting: status !== 'connected' });
      if (status === 'error') onError(Error('Live channel unavailable'));
    },
  });
  return () => channel.close();
}
