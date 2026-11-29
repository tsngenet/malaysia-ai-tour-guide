import React from 'react';

const EARTH_RADIUS_M = 6371000;

export function haversineMeters(a, b) {
  if (!a || !b) return 0;
  const lat1 = Number(a.lat);
  const lng1 = Number(a.lng);
  const lat2 = Number(b.lat);
  const lng2 = Number(b.lng);
  if (![lat1, lng1, lat2, lng2].every(Number.isFinite)) return 0;
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * s2 * s2;
  return 2 * EARTH_RADIUS_M * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function computePolylineDistanceMeters(points) {
  if (!Array.isArray(points) || points.length < 2) return 0;
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    if (typeof curr?.distanceTo === 'function') {
      total += curr.distanceTo(prev);
    } else {
      total += haversineMeters(prev, curr);
    }
  }
  return total;
}

export function formatGeodesicDistance(meters) {
  const m = Number(meters) || 0;
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

export function MapControls({
  onFit,
  fitLabel = 'Fit places',
  onZoomSelect,
  zoomPlaceholder = 'Zoom',
  measuring = false,
  onToggleRuler,
  rulerLabel = 'Ruler',
  endRulerLabel = 'End ruler',
  pointsCount = 0,
  distanceMeters = 0,
  onUndoPoint,
  northLabel = 'North up',
  rulerHint = 'Tap points · Straight-line total:',
  undoLabel = 'Undo',
  presetLabels = {
    country: 'Country',
    district: 'District',
    city: 'City',
    walking: 'Walking',
    pin: 'Pin detail'
  }
}) {
  return (
    <>
      <div className="collector-map-tools" role="toolbar" aria-label="Map tools">
        <span aria-label={northLabel} title={northLabel}>↑ N</span>
        <button type="button" onClick={onFit}>{fitLabel}</button>
        <select
          aria-label="Map zoom preset"
          value=""
          onChange={(e) => {
            if (e.target.value) onZoomSelect?.(Number(e.target.value));
          }}
        >
          <option value="">{zoomPlaceholder}</option>
          <option value="6">{presetLabels.country}</option>
          <option value="10">{presetLabels.district}</option>
          <option value="13">{presetLabels.city}</option>
          <option value="16">{presetLabels.walking}</option>
          <option value="19">{presetLabels.pin}</option>
        </select>
        <button type="button" aria-pressed={measuring} onClick={onToggleRuler}>
          {measuring ? endRulerLabel : rulerLabel}
        </button>
      </div>
      {measuring && (
        <div className="collector-ruler-status" role="status" data-testid="map-ruler-status">
          {rulerHint} <strong>{formatGeodesicDistance(distanceMeters)}</strong>{' '}
          <button type="button" onClick={onUndoPoint} disabled={!pointsCount}>
            {undoLabel}
          </button>
        </div>
      )}
    </>
  );
}
