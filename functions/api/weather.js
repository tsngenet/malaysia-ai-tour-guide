import { areas, forecastFor, malaysiaDay } from '../../src/lib/stopWeather.js';

export async function onRequestGet({request, waitUntil}, now = Date.now(), get = fetch) {
  const url = new URL(request.url);
  const area = url.searchParams.get('area');
  const fail = status => Response.json({error:'forecast-unavailable'}, { status, headers:{'Cache-Control':'no-store'} });
  if (!area || !Object.hasOwn(areas,area)) return fail(400);
  const day = malaysiaDay(now);
  const cache = globalThis.caches?.default;
  const key = new Request(url.origin+'/api/weather?day='+day);
  try {
    let rows;
    const hit = await cache?.match(key);
    if (hit) rows = await hit.json();
    else {
      const response = await get('https://api.data.gov.my/weather/forecast/?filter='+day+'@date&limit=1000',
        { signal: AbortSignal.timeout(6500), redirect:'manual' });
      if (!response.ok) return fail(503);
      rows = await response.json();
      if (!Array.isArray(rows) || !rows.some(r=>r?.date===day)) return fail(503);
      if (cache) waitUntil(cache.put(key,Response.json(rows,{headers:{'Cache-Control':'public, max-age=900'}})).catch(()=>{}));
    }
    const result = forecastFor(rows,area,day);
    if (!result) return fail(404);
    return Response.json(result,{headers:{'Cache-Control':'private, max-age=300'}});
  } catch { return fail(503); }
}
