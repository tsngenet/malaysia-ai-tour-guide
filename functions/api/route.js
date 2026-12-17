// Server-side road routing proxy. Keeps the routing upstream and any future
// provider key off the client; the client falls back to a labelled straight
// line when this endpoint is unavailable or returns an empty geometry.

const MAX_POINTS = 25;
const ROUTE_TIMEOUT_MS = 8000;

function isValidPoint(p) {
  return Array.isArray(p) && p.length >= 2 &&
    Number.isFinite(p[0]) && Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180;
}

export async function onRequestPost({ request }) {
  let body;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON' }, { status: 400 });
  }
  const points = Array.isArray(body?.points) ? body.points : [];
  if (points.length < 2 || points.length > MAX_POINTS || !points.every(isValidPoint)) {
    return Response.json({ error: 'points must be 2-25 [lat, lng] pairs' }, { status: 400 });
  }

  const coordString = points.map(([lat, lng]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(';');
  const upstream = `https://router.project-osrm.org/route/v1/driving/${coordString}?overview=full&geometries=geojson&steps=false`;

  const cacheKey = new Request(`https://maig-edge-cache.internal/api/route?${encodeURIComponent(coordString)}`, { method: 'GET' });
  const hasEdgeCache = typeof caches !== 'undefined' && typeof caches.default !== 'undefined';
  if (hasEdgeCache) {
    try {
      const hit = await caches.default.match(cacheKey);
      if (hit) return hit;
    } catch {
      // Cache is an optimization only.
    }
  }

  try {
    const resp = await fetch(upstream, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'MAIG-RouteProxy/1.0' },
      signal: AbortSignal.timeout(ROUTE_TIMEOUT_MS)
    });
    if (!resp.ok) {
      return Response.json({ error: 'Routing provider unavailable' }, { status: 502 });
    }
    const data = await resp.json();
    const route = data?.routes?.[0];
    const coords = route?.geometry?.coordinates;
    if (!Array.isArray(coords) || coords.length < 2) {
      return Response.json({ error: 'No route geometry' }, { status: 502 });
    }
    const geometry = coords.map(([lng, lat]) => [lat, lng]);
    const result = Response.json({
      source: 'osrm',
      geometry,
      distance: route.distance ?? null,
      duration: route.duration ?? null
    }, {
      headers: { 'Cache-Control': 'public, max-age=86400' }
    });
    if (hasEdgeCache) {
      try {
        await caches.default.put(cacheKey, result.clone());
      } catch {
        // Ignore cache write failures.
      }
    }
    return result;
  } catch {
    return Response.json({ error: 'Routing provider timed out' }, { status: 504 });
  }
}
