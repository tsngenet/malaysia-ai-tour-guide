/**
 * Journey State Engine
 * Manages journey progression along ordered stops:
 * UPCOMING -> APPROACHING -> HERE -> VISITED -> NEXT
 *
 * Uses local Haversine calculations without continuous external API calls.
 * Trigger radii are configurable per stop/attraction.
 */

import { distanceMetres } from './distance.js';
import { ATTRACTIONS } from '../data/attractions.js';

export const JOURNEY_STATUS = {
  UPCOMING: 'UPCOMING',
  APPROACHING: 'APPROACHING',
  HERE: 'HERE',
  VISITED: 'VISITED',
  COMPLETED: 'COMPLETED'
};

/**
 * How far beyond the immediate radius a reading may drift while the HERE state
 * is held. Absorbs GPS jitter at the arrival boundary; a genuine exit clears.
 */
export const ARRIVAL_EXIT_MARGIN_METRES = 25;

/**
 * Creates the mutable arrival state passed to evaluateJourneyProgress.
 * Scoped to one journey: create a fresh state per tour and the engine resets
 * it per stop. Callers may omit it; the engine then stays stateless.
 */
export function createArrivalState() {
  return { stopId: null, here: false };
}

/**
 * Resolves stop details combining custom tour stop data with the Attraction Library
 */
export function resolveStopDetails(stop, lang = 'en') {
  if (!stop) return null;

  const attraction = stop.attractionId ? ATTRACTIONS[stop.attractionId] : null;

  if (stop.isCustom || !stop.attractionId) {
    return {
      stopId: stop.stopId,
      isCustom: true,
      placeId: null,
      name: stop.title?.[lang] || stop.title?.en || (attraction ? (attraction.name?.[lang] || attraction.name?.en) : 'Tour Stop'),
      coordinates: stop.coordinates || (attraction ? attraction.coordinates : null),
      triggerRadiusMeters: stop.triggerRadiusMeters || (attraction ? attraction.triggerRadiusMeters : 500),
      shortIntro: stop.customNarration?.[lang] || stop.customNarration?.en || '',
      narration: stop.customNarration?.[lang] || stop.customNarration?.en || '',
      interestingFacts: [],
      facilities: null,
      sourceReferences: [],
      heroVisual: stop.heroVisual || null
    };
  }

  if (!attraction) {
    return {
      stopId: stop.stopId,
      isCustom: false,
      placeId: stop.attractionId,
      name: stop.title?.[lang] || stop.title?.en || ('Stop ' + stop.stopId),
      coordinates: stop.coordinates || null,
      triggerRadiusMeters: stop.triggerRadiusMeters || 500,
      shortIntro: '',
      narration: '',
      interestingFacts: [],
      facilities: null,
      sourceReferences: []
    };
  }

  return {
    stopId: stop.stopId,
    isCustom: false,
    placeId: attraction.placeId,
    name: attraction.name?.[lang] || attraction.name?.en || attraction.placeId,
    coordinates: attraction.coordinates,
    triggerRadiusMeters: stop.triggerRadiusMeters || attraction.triggerRadiusMeters || 500,
    shortIntro: attraction.shortIntro?.[lang] || attraction.shortIntro?.en || '',
    narration: attraction.narration?.[lang] || attraction.narration?.en || '',
    interestingFacts: (attraction.interestingFacts || []).map(f => f[lang] || f.en),
    facilities: attraction.facilities,
    sourceReferences: attraction.sourceReferences || [],
    lastVerified: attraction.lastVerified,
    heroVisual: attraction.heroVisual || null
  };
}

/**
 * Calculates current stop status and distances for the active tour.
 * Given GPS position (lat, lng), stops array, currentIndex, and visitedStopIds set.
 */
export function evaluateJourneyProgress({ currentPos, stops, currentIndex = 0, visitedIds = new Set(), lang = 'en', arrivalState = null }) {
  if (!stops || stops.length === 0) {
    return {
      currentStop: null,
      currentStatus: JOURNEY_STATUS.COMPLETED,
      distanceMeters: null,
      nextStop: null,
      allStopsWithState: []
    };
  }

  // Build resolved stops with coordinates & distances
  const resolvedList = stops.map((stop, idx) => {
    const details = resolveStopDetails(stop, lang);
    let distance = null;
    if (
      currentPos &&
      details.coordinates &&
      typeof details.coordinates.lat === 'number' &&
      typeof details.coordinates.lng === 'number' &&
      !(details.coordinates.lat === 0 && details.coordinates.lng === 0)
    ) {
      distance = distanceMetres(
        currentPos.lat,
        currentPos.lng,
        details.coordinates.lat,
        details.coordinates.lng
      );
    }
    const isVisited = visitedIds.has(details.stopId) || idx < currentIndex;
    return {
      ...details,
      index: idx,
      distanceMeters: distance,
      isVisited
    };
  });

  // Check if journey is finished
  if (currentIndex >= resolvedList.length) {
    return {
      currentStop: resolvedList[resolvedList.length - 1],
      currentStatus: JOURNEY_STATUS.COMPLETED,
      distanceMeters: null,
      nextStop: null,
      allStopsWithState: resolvedList
    };
  }

  const active = resolvedList[currentIndex];
  let status = JOURNEY_STATUS.UPCOMING;
  const immediateRadius = Math.min(150, (active.triggerRadiusMeters || 500) * 0.4);

  // Arrival hysteresis: the state resets automatically when the active stop
  // changes (advance to next stop, tour change with a fresh state object), so
  // a held HERE never leaks into another stop.
  if (arrivalState && arrivalState.stopId !== active.stopId) {
    arrivalState.stopId = active.stopId;
    arrivalState.here = false;
  }
  let holdHere = false;
  if (arrivalState && arrivalState.here && arrivalState.stopId === active.stopId) {
    if (
      active.distanceMeters !== null &&
      active.distanceMeters <= immediateRadius + ARRIVAL_EXIT_MARGIN_METRES
    ) {
      holdHere = true;
    } else {
      // A genuine exit beyond the arrival radius plus margin clears the state;
      // a genuine return re-registers on the next in-radius reading.
      arrivalState.here = false;
    }
  }

  if (active.distanceMeters !== null) {
    if (active.distanceMeters <= immediateRadius) {
      if (arrivalState) arrivalState.here = true;
      status = JOURNEY_STATUS.HERE;
    } else if (holdHere) {
      status = JOURNEY_STATUS.HERE;
    } else if (active.distanceMeters <= active.triggerRadiusMeters) {
      status = JOURNEY_STATUS.APPROACHING;
    } else {
      status = JOURNEY_STATUS.UPCOMING;
    }
  }

  const nextStop = currentIndex + 1 < resolvedList.length ? resolvedList[currentIndex + 1] : null;

  return {
    currentStop: active,
    currentStatus: status,
    distanceMeters: active.distanceMeters,
    nextStop,
    allStopsWithState: resolvedList
  };
}

// A real exit can still be inside the larger approach radius. A lost fix is not an exit.
export function shouldAdvanceAfterExit(progress, arrivedStopId) {
  if (!arrivedStopId || progress.currentStop?.stopId !== arrivedStopId || !progress.nextStop) return false;
  if (!Number.isFinite(progress.distanceMeters)) return false;
  const radius = Math.min(150, (progress.currentStop.triggerRadiusMeters || 500) * 0.4);
  return progress.currentStatus !== JOURNEY_STATUS.HERE &&
    progress.distanceMeters > radius + ARRIVAL_EXIT_MARGIN_METRES;
}
