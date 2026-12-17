/**
 * Automatic arrival controller built on the existing journey engine.
 *
 * - Reuses evaluateJourneyProgress arrival hysteresis (HERE holds through
 *   boundary jitter until a genuine exit past immediate radius + 25 m).
 * - Announces a stop at most once per arrival, even under repeated or
 *   oscillating GPS samples.
 * - Emits a departure event only after a genuine exit, so callers can advance
 *   to the next POI or stop narration.
 */
import {
  evaluateJourneyProgress,
  createArrivalState,
  JOURNEY_STATUS,
  ARRIVAL_EXIT_MARGIN_METRES
} from './journeyEngine.js';

export function createArrivalTracker({ muted = false, onArrive, onDepart } = {}) {
  const arrivalState = createArrivalState();
  const announced = new Set();
  let wasHere = false;
  let activeStopId = null;
  let currentMuted = Boolean(muted);

  function evaluate({ currentPos, stops, currentIndex = 0, visitedIds = new Set(), lang = 'en' }) {
    const progress = evaluateJourneyProgress({
      currentPos,
      stops,
      currentIndex,
      visitedIds,
      lang,
      arrivalState
    });
    const stop = progress.currentStop;
    let arrived = null;
    let departed = null;

    if (stop && currentIndex < (stops?.length || 0)) {
      if (activeStopId !== stop.stopId) {
        wasHere = false;
        activeStopId = stop.stopId;
      }
      const isHere = progress.currentStatus === JOURNEY_STATUS.HERE;
      if (isHere && !wasHere && !announced.has(stop.stopId)) {
        announced.add(stop.stopId);
        arrived = stop;
        if (!currentMuted && typeof onArrive === 'function') onArrive(stop);
      }
      const immediateRadius = Math.min(150, (stop.triggerRadiusMeters || 500) * 0.4);
      const exitDistance = immediateRadius + ARRIVAL_EXIT_MARGIN_METRES;
      if (
        wasHere &&
        !isHere &&
        stop.distanceMeters !== null &&
        stop.distanceMeters > exitDistance
      ) {
        departed = stop;
        if (typeof onDepart === 'function') onDepart(stop);
      }
      wasHere = isHere;
    } else if (!stop) {
      wasHere = false;
      activeStopId = null;
    }

    return {
      ...progress,
      arrivalEvent: arrived ? 'arrived' : null,
      departedStop: departed
    };
  }

  return {
    evaluate,
    isMuted: () => currentMuted,
    setMuted(next) {
      currentMuted = Boolean(next);
    },
    isAnnounced: (stopId) => announced.has(stopId),
    markAnnounced(stopId) {
      announced.add(stopId);
    },
    replay(stopId) {
      if (stopId == null) announced.clear();
      else announced.delete(stopId);
    },
    reset() {
      announced.clear();
      wasHere = false;
      activeStopId = null;
      arrivalState.stopId = null;
      arrivalState.here = false;
    }
  };
}
