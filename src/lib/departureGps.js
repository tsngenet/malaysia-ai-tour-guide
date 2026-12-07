import { distanceMetres } from './distance.js';
import { validFix } from './driverRecorder.js';

export function departureStopRadius(stop) {
  const radius = stop?.triggerRadiusMeters;
  return Number.isFinite(radius) && radius > 0 ? radius : 500;
}

export function departureGpsReading(stop, { coords, timestamp }) {
  const point = stop?.coordinates;
  if (!point || !Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return null;
  const fix = validFix({
    lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy, timestamp
  }, Date.now(), 15000);
  if (!fix) return null;

  const radius = departureStopRadius(stop);
  const arrivalRadius = Math.min(150, radius * 0.4);
  const distance = distanceMetres(point.lat, point.lng, fix.lat, fix.lng);
  return {
    distance,
    timestamp,
    arrived: distance + fix.accuracy <= arrivalRadius,
    approaching: distance + fix.accuracy <= radius,
    outside: distance - fix.accuracy > radius + 50
  };
}

export function observeDepartureStop(previous, reading) {
  if (!reading) return { ...previous, outsideSince: null };
  if (previous.lastTimestamp != null && reading.timestamp <= previous.lastTimestamp) return previous;

  const outsideSince = previous.arrived && reading.outside
    ? (reading.timestamp - previous.lastTimestamp <= 30000 ? previous.outsideSince : null) ?? reading.timestamp
    : null;
  return {
    arrived: previous.arrived || reading.arrived,
    lastTimestamp: reading.timestamp,
    outsideSince,
    advance: outsideSince != null && reading.timestamp - outsideSince >= 15000
  };
}
