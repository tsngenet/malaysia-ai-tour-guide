// Approximate forecast areas for the tour catalogue. Never send device positions,
// coordinates, tour IDs, passenger details or names of custom places upstream.
export const areas = {
  'Kuala Lumpur':['Kuala Lumpur','W.P. Kuala Lumpur','WP Kuala Lumpur'],
  Putrajaya:['Putrajaya','W.P. Putrajaya','WP Putrajaya'],
  Melaka:['Bandaraya Melaka','Bandar Melaka','Melaka Tengah','Melaka'], Ipoh:['Ipoh','Kinta'],
  Penang:['Pulau Pinang'], 'Kuala Selangor':['Kuala Selangor'],
  'Genting Highlands':['Genting Highlands','Genting Highland'],
  'Cameron Highlands':['Cameron Highlands','Cameron Highland'], Kampar:['Kampar']
};
const centres = [
  ['Kuala Lumpur',3.14,101.69,16],['Putrajaya',2.93,101.69,8],
  ['Melaka',2.19,102.25,16],['Ipoh',4.60,101.08,13],['Penang',5.40,100.32,18],
  ['Kuala Selangor',3.34,101.25,12],['Genting Highlands',3.42,101.79,6],
  ['Cameron Highlands',4.47,101.38,13],['Kampar',4.31,101.15,10]
];
export function forecastArea(point, destination) {
  if (Number.isFinite(point?.lat) && Number.isFinite(point?.lng)) {
    const match = centres.find(([,lat,lng,r]) => Math.hypot(point.lat-lat,point.lng-lng)*111 <= r);
    if (match) return match[0];
  }
  return Object.hasOwn(areas, destination) ? destination : null;
}
export const malaysiaDay = ms => new Date(ms + 8*3600000).toISOString().slice(0,10);
export function forecastFor(rows, area, day) {
  if (!Array.isArray(rows) || !Object.hasOwn(areas,area)) return null;
  for (const name of areas[area]) {
    const r = rows.find(row => row?.date === day && row.location?.location_name === name);
    if (!r) continue;
    const periods = [r.morning_forecast,r.afternoon_forecast,r.night_forecast];
    if (!periods.every(v=>typeof v === 'string' && v.trim() && v.length <= 140)) continue;
    const range = Number.isFinite(r.min_temp) && Number.isFinite(r.max_temp) &&
      r.min_temp <= r.max_temp ? [r.min_temp,r.max_temp] : null;
    return { area, name, day, periods, range };
  }
  return null;
}
export function describeWeather(text,lang) {
  if (lang === 'ms') return text;
  if (/^tiada hujan/i.test(text)) return 'No rain expected';
  if (/ribut petir/i.test(text)) return 'Thunderstorms possible';
  if (/hujan/i.test(text)) return 'Rain possible';
  if (/berawan|mendung/i.test(text)) return 'Cloudy';
  return text;
}
