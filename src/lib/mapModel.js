/**
 * Pure helpers for the interactive itinerary map, live vehicle state,
 * route fallback labels and QR payload parsing. No DOM or Leaflet imports so
 * every rule here is unit-testable in Node.
 */

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const OSM_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors';
export const ROUTE_ROAD_LABEL = 'Road-following route';
export const ROUTE_FALLBACK_LABEL = 'Straight-line fallback — road route unavailable';
export const LIVE_STALE_MS = 25000;
export const LIVE_LOST_MS = 90000;
export const WEAK_ACCURACY_METRES = 80;

function isFiniteNumber(n) {
  return typeof n === 'number' && Number.isFinite(n);
}

/**
 * Accepts {lat,lng}, {latitude,longitude}, GeoJSON-style [lng,lat] or null.
 * Null Island (0,0) is treated as a missing-coordinate sentinel, not a stop.
 */
export function toCoordinate(value) {
  if (value == null) return null;
  let lat;
  let lng;
  if (Array.isArray(value)) {
    if (value.length < 2) return null;
    lng = Number(value[0]);
    lat = Number(value[1]);
  } else if (typeof value === 'object') {
    lat = value.lat ?? value.latitude;
    lng = value.lng ?? value.lon ?? value.longitude;
  } else {
    return null;
  }
  if (!isFiniteNumber(lat) || !isFiniteNumber(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

function localizedValue(value, fallback = '') {
  if (value == null) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'object') {
    return value.en || value.ms || value.zh || value.yue || fallback;
  }
  return fallback;
}

function normalizeLanguageMap(value) {
  if (value == null) return {};
  if (typeof value === 'string') return { en: value };
  if (typeof value === 'object') {
    return {
      en: value.en || '',
      ms: value.ms || '',
      zh: value.zh || '',
      yue: value.yue || ''
    };
  }
  return {};
}

export function pickLocalized(map, lang = 'en', fallback = '') {
  if (!map || typeof map !== 'object') return fallback;
  return map[lang] || map.en || map.ms || map.zh || map.yue || fallback;
}

/**
 * Normalises main-app tour stops, passenger departure snapshots and ad-hoc
 * stops into one map shape. Coordinates are never invented: a stop without a
 * verified coordinate keeps lat/lng null and is listed without a pin.
 */
export function normalizeStops(stops, resolveAttraction) {
  if (!Array.isArray(stops)) return [];
  return stops.map((raw, index) => {
    const stop = raw || {};
    const attraction =
      typeof resolveAttraction === 'function' && stop.attractionId
        ? resolveAttraction(stop.attractionId)
        : null;
    const coord =
      toCoordinate(stop.coordinates) ||
      toCoordinate(stop.coordinate) ||
      toCoordinate(attraction && attraction.coordinates);
    const titles = {
      ...normalizeLanguageMap(attraction && attraction.name),
      ...normalizeLanguageMap(stop.titles),
      ...normalizeLanguageMap(stop.title)
    };
    const stories = {
      ...normalizeLanguageMap(attraction && attraction.narration),
      ...normalizeLanguageMap(stop.stories),
      ...normalizeLanguageMap(stop.story),
      ...normalizeLanguageMap(stop.customNarration)
    };
    const heroVisual = stop.heroVisual || (attraction && attraction.heroVisual) || null;
    const imageUrl =
      (heroVisual && (heroVisual.imageUrl || heroVisual.url || heroVisual.src)) ||
      stop.imageUrl ||
      stop.photoUrl ||
      (attraction && (attraction.imageUrl || attraction.photoUrl)) ||
      null;
    return {
      id: String(stop.stopId ?? stop.id ?? `stop-${index + 1}`),
      order: index,
      number: index + 1,
      title: pickLocalized(titles, 'en', `Stop ${index + 1}`),
      titles,
      story: pickLocalized(stories, 'en', ''),
      stories,
      lat: coord ? coord.lat : null,
      lng: coord ? coord.lng : null,
      hasCoordinates: Boolean(coord),
      coordinates: coord,
      attractionId: stop.attractionId || null,
      placeId: stop.attractionId || (attraction && attraction.placeId) || null,
      imageUrl,
      shortIntro: localizedValue(attraction && attraction.shortIntro, ''),
      triggerRadiusMeters: stop.triggerRadiusMeters || (attraction && attraction.triggerRadiusMeters) || 500
    };
  });
}

export function distanceMetersBetween(a, b) {
  if (!a || !b) return null;
  const lat1 = Number(a.lat ?? a.latitude);
  const lng1 = Number(a.lng ?? a.longitude);
  const lat2 = Number(b.lat ?? b.latitude);
  const lng2 = Number(b.lng ?? b.longitude);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return null;
  return haversineMeters({ lat: lat1, lng: lng1 }, { lat: lat2, lng: lng2 });
}

export function estimateEtaSeconds({ distanceMeters, speedMps = 0, fallbackMps = 0 } = {}) {
  if (!Number.isFinite(distanceMeters) || distanceMeters < 0) return null;
  const speed = Number.isFinite(speedMps) && speedMps > 0 ? speedMps : fallbackMps;
  if (!Number.isFinite(speed) || speed <= 0) return null;
  return Math.round(distanceMeters / speed);
}

export function formatEta(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  if (seconds < 60) return '<1 min';
  const minutes = Math.round(seconds / 60);
  if (minutes >= 60) {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  return `${minutes} min`;
}

export function formatRouteDistanceLabel(meters, isRoadRoute) {
  const prefix = isRoadRoute ? 'Road route' : 'Direct fallback line';
  if (!Number.isFinite(meters) || meters <= 0) return prefix;
  if (meters < 1000) return `${prefix} · ${Math.round(meters)} m`;
  return `${prefix} · ${(meters / 1000).toFixed(1)} km`;
}

// Leaflet, /api/route and the local route cache all use [lat, lng].
// Keep this separate from raw OSRM / GeoJSON, which is [lng, lat].
function mapPoint(point) {
  if (!Array.isArray(point)) return toCoordinate(point);
  return toCoordinate({ lat: point[0], lng: point[1] });
}

export function normalizeMapRoute(geometry) {
  if (!Array.isArray(geometry) || geometry.length < 2) return [];
  const points = [];
  for (const item of geometry) {
    const coord = mapPoint(item);
    if (!coord) return [];
    points.push([coord.lat, coord.lng]);
  }
  return points;
}

export function polylineLengthMeters(coords) {
  if (!Array.isArray(coords) || coords.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) {
    const d = haversineMeters(mapPoint(coords[i - 1]), mapPoint(coords[i]));
    if (Number.isFinite(d)) total += d;
  }
  return total;
}

export function haversineMeters(a, b) {
  const p = toCoordinate(a);
  const q = toCoordinate(b);
  if (!p || !q) return null;
  const rad = Math.PI / 180;
  const dLat = (q.lat - p.lat) * rad;
  const dLng = (q.lng - p.lng) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(p.lat * rad) * Math.cos(q.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export function bearingDegrees(from, to) {
  const a = toCoordinate(from);
  const b = toCoordinate(to);
  if (!a || !b) return 0;
  const rad = Math.PI / 180;
  const y = Math.sin((b.lng - a.lng) * rad) * Math.cos(b.lat * rad);
  const x =
    Math.cos(a.lat * rad) * Math.sin(b.lat * rad) -
    Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos((b.lng - a.lng) * rad);
  return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
}

/** Slippy-map world pixel projection used for zoom-aware marker clustering. */
export function projectPoint(coord, zoom, tileSize = 256) {
  const p = toCoordinate(coord);
  if (!p) return null;
  const world = tileSize * 2 ** zoom;
  const x = ((p.lng + 180) / 360) * world;
  const siny = Math.min(0.9999, Math.max(-0.9999, Math.sin((p.lat * Math.PI) / 180)));
  const y = (0.5 - Math.log((1 + siny) / (1 - siny)) / (4 * Math.PI)) * world;
  return { x, y };
}

/**
 * Groups overlapping numbered pins at a zoom level so dense itineraries stay
 * tappable. Points within thresholdPx of a group's seed merge into one cluster.
 * Pinned ids (selected/current stop) are never swallowed into a cluster.
 */
export function clusterStops(stops, zoom, { thresholdPx = 46, pinnedIds = [] } = {}) {
  const list = Array.isArray(stops) ? stops : [];
  const pinned = new Set(pinnedIds.map(String));
  const items = [];
  list.forEach((stop, index) => {
    const coord = toCoordinate(stop);
    if (!coord) return;
    const px = projectPoint(coord, zoom);
    const id = String(stop.id ?? stop.stopId ?? index);
    items.push({ stop, index, id, coord, px, pinned: pinned.has(id) });
  });

  const assignable = items.filter((it) => !it.pinned);
  const used = new Set();
  const clusters = [];
  const thresholdSq = thresholdPx * thresholdPx;

  for (const seed of assignable) {
    if (used.has(seed)) continue;
    const members = [seed];
    used.add(seed);
    for (const other of assignable) {
      if (used.has(other)) continue;
      const dx = other.px.x - seed.px.x;
      const dy = other.px.y - seed.px.y;
      if (dx * dx + dy * dy <= thresholdSq) {
        members.push(other);
        used.add(other);
      }
    }
    const lat = members.reduce((sum, m) => sum + m.coord.lat, 0) / members.length;
    const lng = members.reduce((sum, m) => sum + m.coord.lng, 0) / members.length;
    clusters.push({
      id: members.map((m) => m.id).join('|'),
      count: members.length,
      lat,
      lng,
      stopIds: members.map((m) => m.id),
      indices: members.map((m) => m.index),
      anchorIndex: members[0].index,
      pinned: false
    });
  }

  for (const item of items.filter((it) => it.pinned)) {
    clusters.push({
      id: item.id,
      count: 1,
      lat: item.coord.lat,
      lng: item.coord.lng,
      stopIds: [item.id],
      indices: [item.index],
      anchorIndex: item.index,
      pinned: true
    });
  }

  return clusters.sort((a, b) => a.anchorIndex - b.anchorIndex);
}

export function polylineForStops(stops) {
  const points = [];
  for (const stop of Array.isArray(stops) ? stops : []) {
    const coord = toCoordinate(stop);
    if (coord) points.push([coord.lat, coord.lng]);
  }
  return points;
}

/** Normalises OSRM-like geometry ([lng,lat] pairs or objects) to [lat,lng]. */
export function normalizeRouteGeometry(geometry) {
  if (!Array.isArray(geometry)) return [];
  const out = [];
  for (const item of geometry) {
    let coord;
    if (Array.isArray(item)) {
      coord = toCoordinate([item[0], item[1]]);
    } else {
      coord = toCoordinate(item);
    }
    if (coord) out.push([coord.lat, coord.lng]);
  }
  return out;
}

export function routeCacheKey(stops) {
  return (Array.isArray(stops) ? stops : [])
    .map((s) => {
      const c = toCoordinate(s);
      return c ? `${c.lat.toFixed(3)},${c.lng.toFixed(3)}` : '-';
    })
    .join(';');
}

export function formatAge(ms) {
  if (!Number.isFinite(ms) || ms < 1000) return 'just now';
  if (ms < 60000) return `${Math.round(ms / 1000)} s ago`;
  if (ms < 3600000) return `${Math.round(ms / 60000)} min ago`;
  return `${Math.round(ms / 3600000)} h ago`;
}

function readTimestampMs(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value && typeof value.toMillis === 'function') return value.toMillis();
  if (value && typeof value.seconds === 'number') return value.seconds * 1000;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function normalizeVehicle(vehicle) {
  if (!vehicle || typeof vehicle !== 'object') return null;
  const coord = toCoordinate({
    lat: vehicle.lat ?? vehicle.latitude,
    lng: vehicle.lng ?? vehicle.lon ?? vehicle.longitude
  });
  if (!coord) return null;
  const updatedAtMs = readTimestampMs(
    vehicle.updatedAtMs ?? vehicle.updatedAt ?? vehicle.updated_at ?? vehicle.at
  );
  return {
    lat: coord.lat,
    lng: coord.lng,
    heading: isFiniteNumber(vehicle.heading) ? vehicle.heading : 0,
    accuracy: isFiniteNumber(vehicle.accuracy) ? vehicle.accuracy : null,
    speed: isFiniteNumber(vehicle.speed) ? vehicle.speed : null,
    updatedAtMs
  };
}

/**
 * Classifies the shared driver fix so the UI can show live, stale, weak-signal
 * and lost states without ever presenting an old fix as current.
 */
export function vehicleFreshness(vehicle, now = Date.now(), opts = {}) {
  const staleMs = opts.staleMs ?? LIVE_STALE_MS;
  const lostMs = opts.lostMs ?? LIVE_LOST_MS;
  const normalized = normalizeVehicle(vehicle);
  if (!normalized || normalized.updatedAtMs == null) {
    return {
      state: 'none',
      ageMs: null,
      weakSignal: false,
      label: 'Waiting for driver GPS…',
      vehicle: normalized
    };
  }
  const ageMs = Math.max(0, now - normalized.updatedAtMs);
  const weakSignal = normalized.accuracy != null && normalized.accuracy > WEAK_ACCURACY_METRES;
  let state = 'live';
  if (ageMs > lostMs) state = 'lost';
  else if (ageMs > staleMs) state = 'stale';
  let label;
  if (state === 'live') label = `Driver GPS live · updated ${formatAge(ageMs)}`;
  else if (state === 'stale') label = `Driver GPS stale · last seen ${formatAge(ageMs)}`;
  else label = `Driver signal lost · last seen ${formatAge(ageMs)}`;
  if (state === 'live' && weakSignal) label += ' · weak signal';
  return { state, ageMs, weakSignal, label, vehicle: normalized };
}

export function interpolatePosition(from, to, t) {
  const a = toCoordinate(from);
  const b = toCoordinate(to);
  const k = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 1));
  if (!a) return b ? { lat: b.lat, lng: b.lng, heading: to.heading || 0 } : null;
  if (!b) return { lat: a.lat, lng: a.lng, heading: from.heading || 0 };
  return {
    lat: a.lat + (b.lat - a.lat) * k,
    lng: a.lng + (b.lng - a.lng) * k,
    heading: isFiniteNumber(to.heading) ? to.heading : isFiniteNumber(from.heading) ? from.heading : 0
  };
}

export function buildJoinUrl(origin, invite) {
  const base = String(origin || '').replace(/\/+$/, '');
  return `${base}/passenger.html#join/${invite}`;
}

/**
 * Understands every QR/link shape MAIG produces:
 *  - passenger departure invite: .../passenger.html#join/<invite>
 *  - personal trip/van link: .../passenger.html#trip/<sid>/<uid>
 *  - published tour link: /?tour=<id> or /#tour/<id> or /#/tour/<id>
 *  - plain manual tour code: MYTG-8812
 */
export function parseQrPayload(raw) {
  const text = typeof raw === 'string' ? raw.trim() : '';
  if (!text) return { kind: 'empty' };
  if (text.length > 2048) return { kind: 'unknown', raw: text };

  const looksLikeUrl =
    /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ||
    text.startsWith('/') ||
    text.startsWith('#') ||
    text.includes('?') ||
    text.includes('passenger.html');

  if (looksLikeUrl) {
    let url;
    try {
      url = new URL(text, 'https://maig.local');
    } catch {
      return { kind: 'unknown', raw: text };
    }
    const hash = url.hash.replace(/^#\/?/, '');
    const [hashPath, hashQuery] = hash.split('?');
    const hashParts = hashPath.split('/').filter(Boolean);
    const hashParams = new URLSearchParams(hashQuery || '');
    const query = url.searchParams;

    const invite =
      query.get('invite') || query.get('join') || hashParams.get('invite') || hashParams.get('join');
    if (invite) return { kind: 'departure', invite, raw: text };

    if (hashParts[0] === 'join' && hashParts[1]) {
      return { kind: 'departure', invite: hashParts[1], raw: text };
    }
    if ((hashParts[0] === 'trip' || hashParts[0] === 'van') && hashParts[1]) {
      return {
        kind: 'session',
        mode: hashParts[0],
        sessionId: hashParts[1],
        uid: hashParts[2] || null,
        raw: text
      };
    }
    if ((hashParts[0] === 'tour' || hashParts[0] === 't') && hashParts[1]) {
      return { kind: 'tour', tourId: hashParts[1], raw: text };
    }
    if (hashParts[0] === 'live' && hashParts[1]) {
      return { kind: 'live', tourId: hashParts[1], raw: text };
    }
    const tourId = query.get('tour');
    if (tourId) return { kind: 'tour', tourId, raw: text };
    const code = query.get('code');
    if (code && /^[A-Za-z0-9_-]{3,64}$/.test(code)) {
      return { kind: 'code', code: code.toUpperCase(), raw: text };
    }
    return { kind: 'unknown', raw: text };
  }

  if (/^[A-Za-z0-9_-]{3,64}$/.test(text)) {
    return { kind: 'code', code: text.toUpperCase(), raw: text };
  }
  return { kind: 'unknown', raw: text };
}

function encodeQrPart(value) {
  const text = String(value);
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    decoded = text;
  }
  return encodeURIComponent(decoded);
}

export function qrTarget(payload, origin = 'https://maig.local') {
  const base = String(origin).replace(/\/+$/, '');
  if (!payload || typeof payload !== 'object') return null;
  if (payload.kind === 'departure' && payload.invite) {
    return { redirect: `${base}/passenger.html#join/${encodeQrPart(payload.invite)}` };
  }
  if (payload.kind === 'session' && payload.sessionId) {
    const mode = payload.mode === 'van' ? 'van' : 'trip';
    const suffix = payload.uid ? `/${encodeQrPart(payload.uid)}` : '';
    return { redirect: `${base}/passenger.html#${mode}/${encodeQrPart(payload.sessionId)}${suffix}` };
  }
  if ((payload.kind === 'tour' || payload.kind === 'live') && payload.tourId) {
    return { tourCode: payload.tourId };
  }
  if (payload.kind === 'code' && payload.code) {
    return { tourCode: payload.code };
  }
  return null;
}

export function stopState(index, currentIndex) {
  if (!Number.isFinite(currentIndex)) return 'upcoming';
  if (index < currentIndex) return 'visited';
  if (index === currentIndex) return 'current';
  return 'upcoming';
}
