/** Recorded-only is deliberately opt-in per published departure. No voice API
 * or browser speech is a substitute for an approved, language-matched clip. */
export const RECORDED_ONLY = 'recorded-only';
const LANGUAGES = ['en', 'ms', 'zh', 'yue'];
const STABLE_ID = /^[A-Za-z0-9_-]{1,96}$/;
// An explicit stop-N from an old ordinal-only snapshot is not a durable key.
const GENERATED_ORDINAL = /^stop-\d+$/i;
const ASSET = /^\/narration\/[A-Za-z0-9][A-Za-z0-9_-]{0,95}\.(?:mp3|wav|m4a|ogg|webm)$/i;

export function stableRecordedStopId(stop) {
  // Live Day Plan IDs identify the original snapshot index, not recordings.
  if (stop?.recordingStopId == null && stop?.stopId != null && stop?.id != null && stop.stopId !== stop.id) return null;
  const id = stop?.recordingStopId ?? stop?.stopId ?? stop?.id;
  return typeof id === 'string' && STABLE_ID.test(id) && !GENERATED_ORDINAL.test(id) ? id : null;
}

function readOwn(object, key) {
  return object && typeof object === 'object' && !Array.isArray(object) && Object.hasOwn(object, key)
    ? object[key] : undefined;
}

function safeClips(value) {
  return Object.fromEntries(LANGUAGES.flatMap((lang) => {
    const asset = readOwn(value, lang);
    return typeof asset === 'string' && ASSET.test(asset) ? [[lang, asset]] : [];
  }));
}

function idsOnce(stops) {
  const counts = new Map();
  for (const stop of stops || []) {
    const id = stableRecordedStopId(stop);
    if (id) counts.set(id, (counts.get(id) || 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count === 1).map(([id]) => id));
}

export function recordedDepartureFields(tour, stops) {
  if (tour?.narrationMode !== RECORDED_ONLY) return {};
  const entries = [...idsOnce(stops)].flatMap((id) => {
    const clips = safeClips(readOwn(tour.recordedNarration, id));
    return Object.keys(clips).length ? [[id, clips]] : [];
  });
  return { narrationMode: RECORDED_ONLY, recordedNarration: Object.fromEntries(entries) };
}

export function recordedNarrationClip(route, stop, language) {
  if (route?.narrationMode !== RECORDED_ONLY || !LANGUAGES.includes(language)) return null;
  const id = stableRecordedStopId(stop);
  if (!id || !idsOnce(route.stops).has(id)) return null;
  const path = readOwn(safeClips(readOwn(route.recordedNarration, id)), language);
  return path ? { stopId: id, path, language, key: JSON.stringify([id, language, path]) } : null;
}

// Messages are private, manually requested and independent of arrival history.
export function tripMessageClips(route, language) {
  if (route?.narrationMode !== RECORDED_ONLY || !route.privateAudio || language !== 'yue') return [];
  return ['Welcome','Lunch','Farewell'].flatMap(name => {
    if (name === 'Welcome' && (!route.welcomeStopId || route.welcomeStopId !== stableRecordedStopId(route.stops?.[0]))) return [];
    const path = safeClips(readOwn(route.announcements,name))[language];
    return path ? [{name,language,path,key:JSON.stringify(['message',name,language,path])}] : [];
  });
}
