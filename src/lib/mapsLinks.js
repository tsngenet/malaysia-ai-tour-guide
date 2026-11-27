import { ATTRACTIONS } from '../data/attractions.js';

/** Only real saved coordinates or explicitly entered names; never fabricate coordinates. */
export function stopMapQuery(stop, destination = 'Malaysia') {
  const attraction = ATTRACTIONS[stop?.attractionId];
  const c = stop?.coordinates || attraction?.coordinates;
  if (Number.isFinite(c?.lat) && Number.isFinite(c?.lng) && c.lat >= -90 && c.lat <= 90 &&
      c.lng >= -180 && c.lng <= 180 && (c.lat !== 0 || c.lng !== 0)) return `${c.lat},${c.lng}`;
  const name = stop?.title?.en || attraction?.name?.en || stop?.name;
  if (!name) return null;
  return [name, destination, 'Malaysia'].filter((v, i, a) => v && a.indexOf(v) === i).join(', ');
}
export function navigationLink(stop, destination) {
  const query = stopMapQuery(stop, destination);
  return query ? 'https://www.google.com/maps/dir/?' +
    new URLSearchParams({api:'1',destination:query,travelmode:'driving',dir_action:'navigate'}) : null;
}
/** Mobile browsers accept up to three intermediate waypoints. Preserve sequence and day boundaries. */
export function routeLinks(stops = [], destination) {
  const results = [];
  let run = [];
  let day = null;
  const flush = () => {
    for (let i=0; i<run.length-1; i+=4) {
      let last = Math.min(i+4,run.length-1);
      let url;
      do {
        const params = new URLSearchParams({api:'1',origin:run[i].query,destination:run[last].query,travelmode:'driving'});
        if (last>i+1) params.set('waypoints',run.slice(i+1,last).map(x=>x.query).join('|'));
        url='https://www.google.com/maps/dir/?'+params;
        if(url.length<=2048) break;
        last--;
      } while(last>i);
      if(last<=i) { i-=3; continue; }
      results.push({day,fromIndex:run[i].index,toIndex:run[last].index,url});
      i=last-4;
    }
    run=[];
  };
  for (let i=0;i<stops.length;i++) {
    const s=stops[i], nextDay=s.day || 1, query=stopMapQuery(s,destination);
    if (day!==nextDay || !query) flush();
    day=nextDay;
    if(query) run.push({index:i,query});
  }
  flush();
  return results;
}
