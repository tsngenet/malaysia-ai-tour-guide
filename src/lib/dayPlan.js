// Only positions in the original passenger snapshot and visit minutes travel
// over the socket. Stories, coordinates and private draft data stay out.
export const validMinutes = n => Number.isInteger(n) && n >= 5 && n <= 360;
export const visitMinutes = n => Number.isFinite(n) ? Math.max(5, Math.min(360, Math.round(n))) : 30;

export function initialPlan(minutes, index = 0) {
  if (!Array.isArray(minutes) || !minutes.length || minutes.length > 100 ||
      !minutes.every(validMinutes) || !Number.isInteger(index) || index < 0 || index >= minutes.length)
    throw Error('invalid-plan');
  return { order: minutes.map((_, i) => i), minutes: [...minutes], index, revision: 0 };
}

export function revisePlan(previous, change) {
  if (!previous || change?.revision !== previous.revision) throw Error('stale-plan');
  const { order, minutes, index } = change;
  const size = previous.order.length;
  if (!Array.isArray(order) || order.length !== size || new Set(order).size !== size ||
      !order.every(i => Number.isInteger(i) && i >= 0 && i < size) ||
      !Array.isArray(minutes) || minutes.length !== size || !minutes.every(validMinutes) ||
      !Number.isInteger(index) || index < previous.index || index > previous.index + 1 || index >= size)
    throw Error('invalid-plan');
  for (let i = 0; i < index; i++) {
    const id = previous.order[i];
    if (order[i] !== id || minutes[id] !== previous.minutes[id]) throw Error('completed-stop');
  }
  return { order: [...order], minutes: [...minutes], index, revision: previous.revision + 1 };
}

export function orderedStops(stops, plan) {
  if (!plan) return stops;
  if (stops.length !== plan.order.length) throw Error('wrong-route');
  return plan.order.map(id => ({ ...stops[id], id: stops[id].id ?? stops[id].stopId ?? 'stop-'+(id+1),
    durationMinutes: plan.minutes[id] }));
}

// Keep manual drive times only on the original leg after drag, touch or a move.
export function moveVisit(stops, from, to) {
  if (from === to || !stops[from] || !stops[to]) return stops;
  const next = [...stops];
  next.splice(to, 0, next.splice(from, 1)[0]);
  const previous = new Map(stops.map((s,i) => [s, stops[i-1]]));
  return next.map((stop,i) => {
    if (previous.get(stop) === next[i-1]) return stop;
    const { manualTravelMinutes, manualTravelFromStopId, ...rest } = stop;
    return rest;
  });
}
