/**
 * A custom stop may be saved without coordinates. If coordinates are provided,
 * both must describe one plausible Earth location; never guess.
 */
export function parseOptionalCoordinates(latitudeInput, longitudeInput) {
  const latText = String(latitudeInput ?? '').trim();
  const lngText = String(longitudeInput ?? '').trim();
  if (!latText && !lngText) return { valid: true, coordinates: null };
  const lat = Number(latText);
  const lng = Number(lngText);
  if (!latText || !lngText || !Number.isFinite(lat) || !Number.isFinite(lng) ||
      lat < -90 || lat > 90 || lng < -180 || lng > 180 ||
      (lat === 0 && lng === 0)) {
    return { valid: false, coordinates: null };
  }
  return { valid: true, coordinates: { lat, lng } };
}

/**
 * Preserve driver-entered stop fields across cloud round-trips.
 * Unverified location stays absent; no coordinates or narration are fabricated.
 */
export function serializeTourStops(stops = []) {
  const fields = [
    'isCustom', 'attractionId', 'title', 'type', 'coordinates',
    'plannedArrival', 'plannedDeparture', 'travelTimeToNextMinutes',
    'manualTravelMinutes', 'triggerRadiusMeters', 'day', 'customNarration',
    'heroVisual', 'stopIndex', 'travelMinutesFromPrev', 'isTravelEstimated',
    'arrivalMinutes', 'arrivalTime', 'visitDurationMinutes',
    'departureMinutes', 'departureTime', 'notes', 'poiRef',
    'manualTravelFromStopId', 'closingTime', 'isTravelUnknown', 'isTimingTentative'
  ];
  return stops.map((s, index) => {
    const result = {
      stopId: String(s.stopId || `stop-${index + 1}`),
      durationMinutes: Number(s.durationMinutes) || 30
    };
    for (const field of fields) {
      if (s[field] !== undefined && s[field] !== null) result[field] = s[field];
    }
    return result;
  });
}

/** Private planning metadata must not appear in passenger snapshots. */
// Public stop payload must conform to the existing Firebase publication rules.
// Draft-only metadata is deliberately retained only in the private draft.
const publicLanguages = ['en', 'zh', 'ms', 'ta', 'yue'];
function publicTextMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(publicLanguages.filter(k => typeof value[k] === 'string').map(k => [k, value[k]]));
}
function publicFields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(keys.filter(k => typeof value[k] === 'string' || (typeof value[k] === 'number' && Number.isFinite(value[k]))).map(k => [k, value[k]]));
}
export function serializePublishedTourStops(stops = []) {
  return serializeTourStops(stops).map(({notes, manualTravelFromStopId, closingTime, ...publicStop}, index, all) => {
    if (manualTravelFromStopId && (manualTravelFromStopId !== all[index-1]?.stopId || (publicStop.day || 1) !== (all[index-1]?.day || 1))) delete publicStop.manualTravelMinutes;
    if (publicStop.title) publicStop.title = publicTextMap(publicStop.title);
    if (publicStop.customNarration) publicStop.customNarration = publicTextMap(publicStop.customNarration);
    if (publicStop.heroVisual) publicStop.heroVisual = publicFields(publicStop.heroVisual, ['type','imageUrl','alt','attribution']);
    if (publicStop.coordinates) {
      const {lat, lng} = publicStop.coordinates;
      if (Number.isFinite(lat) && lat > 0 && lat <= 90 && Number.isFinite(lng) && Math.abs(lng) <= 180) publicStop.coordinates = {lat,lng};
      else delete publicStop.coordinates;
    }
    if (publicStop.poiRef) {
      const poi = publicStop.poiRef;
      const approved = poi.sourceStatus === 'approved';
      publicStop.poiRef = {...publicFields(poi,['poiId','poiVersion','label','sourceStatus','durationMinutes']), name: publicTextMap(poi.name), summary: approved ? publicTextMap(poi.summary) : {}};
      if (!approved) {
        delete publicStop.customNarration;
        delete publicStop.heroVisual;
        delete publicStop.coordinates;
      }
    }
    return publicStop;
  });
}
