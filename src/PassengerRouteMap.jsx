import React, { useEffect, useRef, useState, useCallback } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

const ZOOM_PRESETS = [
  { value: '6', label: 'Country' },
  { value: '10', label: 'District' },
  { value: '13', label: 'City' },
  { value: '16', label: 'Walking' },
  { value: '18', label: 'Pin detail' }
];

export function PassengerRouteMap({ stops = [], index = 0, userPosition = null, onRequestGps, gpsStatus = 'idle' }) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const routeLayerRef = useRef(null);
  const userLayerRef = useRef(null);
  const tileLayerRef = useRef(null);

  const [online, setOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [tileError, setTileError] = useState(false);

  const validPoints = stops.flatMap((s, i) =>
    Number.isFinite(s?.coordinates?.lat) && Number.isFinite(s?.coordinates?.lng)
      ? [{ ...s, i, lat: s.coordinates.lat, lng: s.coordinates.lng }]
      : []
  );

  // Track browser online/offline state
  useEffect(() => {
    const onOnline = () => {
      setOnline(true);
      setTileError(false);
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Initialize Leaflet map once when validPoints exist
  useEffect(() => {
    if (!containerRef.current || !validPoints.length) return undefined;

    const map = L.map(containerRef.current, {
      zoomControl: false,
      scrollWheelZoom: false,
      attributionControl: true
    });
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

    const routeGroup = L.layerGroup().addTo(map);
    const userGroup = L.layerGroup().addTo(map);
    mapRef.current = map;
    routeLayerRef.current = routeGroup;
    userLayerRef.current = userGroup;

    const handleResize = () => map.invalidateSize();
    window.addEventListener('resize', handleResize);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    ro?.observe(containerRef.current);

    setTimeout(() => map.invalidateSize(), 80);

    return () => {
      window.removeEventListener('resize', handleResize);
      ro?.disconnect();
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
      userLayerRef.current = null;
      tileLayerRef.current = null;
    };
  }, [validPoints.length > 0]);

  // Manage street tile layer when online
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    if (online) {
      const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors',
        updateWhenIdle: true,
        keepBuffer: 1
      });
      tiles.on('tileerror', () => setTileError(true));
      tiles.on('load', () => setTileError(false));
      tiles.addTo(map);
      tileLayerRef.current = tiles;
    }

    return undefined;
  }, [online, validPoints.length > 0]);

  // Render route polyline and POI stop markers
  useEffect(() => {
    const map = mapRef.current;
    const group = routeLayerRef.current;
    if (!map || !group || !validPoints.length) return;

    group.clearLayers();
    const latLngs = validPoints.map((p) => [p.lat, p.lng]);

    if (latLngs.length >= 2) {
      L.polyline(latLngs, {
        color: '#98143a',
        weight: 4,
        opacity: 0.78,
        dashArray: '6 6'
      }).addTo(group);
    }

    const bounds = L.latLngBounds([]);
    for (const p of validPoints) {
      const point = [p.lat, p.lng];
      bounds.extend(point);
      const isCurrent = p.i === index;
      const isVisited = p.i < index;
      const color = isCurrent ? '#a20e39' : isVisited ? '#5c6f68' : '#1f4e78';

      const marker = L.circleMarker(point, {
        radius: isCurrent ? 10 : 7,
        color: '#ffffff',
        weight: 2,
        fillColor: color,
        fillOpacity: 1
      });

      const labelText = `${p.i + 1}. ${p.title || 'Stop'}${isCurrent ? ' (Current)' : ''}`;
      marker.bindTooltip(labelText, { direction: 'top', offset: [0, -6] });
      marker.addTo(group);
    }

    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [24, 24], maxZoom: 15 });
    }
  }, [stops, index]);

  // Render passenger current-location GPS marker
  useEffect(() => {
    const group = userLayerRef.current;
    if (!group) return;
    group.clearLayers();

    if (!userPosition || !Number.isFinite(userPosition.latitude) || !Number.isFinite(userPosition.longitude)) {
      return;
    }

    const coords = [userPosition.latitude, userPosition.longitude];
    if (Number.isFinite(userPosition.accuracy) && userPosition.accuracy > 0 && userPosition.accuracy < 5000) {
      L.circle(coords, {
        radius: userPosition.accuracy,
        color: '#0b6e4f',
        weight: 1,
        fillColor: '#0b6e4f',
        fillOpacity: 0.12
      }).addTo(group);
    }

    L.circleMarker(coords, {
      radius: 7,
      color: '#ffffff',
      weight: 2.5,
      fillColor: '#0b6e4f',
      fillOpacity: 1
    })
      .bindTooltip('Your location')
      .addTo(group);
  }, [userPosition]);

  const handleFitRoute = useCallback(() => {
    const map = mapRef.current;
    if (!map || !validPoints.length) return;
    const bounds = L.latLngBounds(validPoints.map((p) => [p.lat, p.lng]));
    if (userPosition && Number.isFinite(userPosition.latitude)) {
      bounds.extend([userPosition.latitude, userPosition.longitude]);
    }
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [24, 24], maxZoom: 15 });
    }
  }, [validPoints, userPosition]);

  const handleFocusStop = useCallback(() => {
    const map = mapRef.current;
    const current = validPoints.find((p) => p.i === index) || validPoints[0];
    if (map && current) {
      map.setView([current.lat, current.lng], Math.max(map.getZoom(), 15), { animate: true });
    }
  }, [validPoints, index]);

  const handleFocusUser = useCallback(() => {
    const map = mapRef.current;
    if (userPosition && Number.isFinite(userPosition.latitude) && map) {
      map.setView([userPosition.latitude, userPosition.longitude], Math.max(map.getZoom(), 15), { animate: true });
    } else {
      onRequestGps?.();
    }
  }, [userPosition, onRequestGps]);

  if (!validPoints.length) {
    return (
      <div className="map-empty-notice" role="status">
        Map coordinates are not available for this route yet. Follow your driver&apos;s live stop updates below.
      </div>
    );
  }

  const currentStop = validPoints.find((p) => p.i === index) || validPoints[0];

  return (
    <section className="passenger-map-section" aria-label="Journey route map">
      <div className="map-toolbar" role="toolbar" aria-label="Map navigation controls">
        <button type="button" className="map-tool-btn" onClick={handleFitRoute}>
          Fit route
        </button>
        <button type="button" className="map-tool-btn" onClick={handleFocusStop}>
          Current stop
        </button>
        <button type="button" className="map-tool-btn" onClick={handleFocusUser}>
          {userPosition ? 'My location' : gpsStatus === 'requesting' ? 'Locating…' : 'Enable GPS'}
        </button>
        <div className="map-zoom-group">
          <button
            type="button"
            className="map-tool-btn map-zoom-btn"
            aria-label="Zoom in"
            onClick={() => mapRef.current?.zoomIn()}
          >
            +
          </button>
          <button
            type="button"
            className="map-tool-btn map-zoom-btn"
            aria-label="Zoom out"
            onClick={() => mapRef.current?.zoomOut()}
          >
            −
          </button>
          <select
            aria-label="Map zoom preset"
            className="map-zoom-select"
            value=""
            onChange={(e) => {
              if (e.target.value && mapRef.current) {
                mapRef.current.setZoom(Number(e.target.value));
              }
            }}
          >
            <option value="">Zoom</option>
            {ZOOM_PRESETS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {(!online || tileError) && (
        <div className="map-offline-banner" role="status" data-testid="passenger-map-offline-notice">
          {!online
            ? 'Offline mode — street tiles unavailable. Route pins and stop details remain available.'
            : 'Some street tiles could not load. Route pins and stop details remain available.'}
        </div>
      )}

      <div
        ref={containerRef}
        className="passenger-map-canvas"
        data-testid="passenger-route-map"
        aria-label="Map of this departure's stops"
      />

      <div className="map-legend-row">
        <span><i className="dot dot-current" /> Current stop</span>
        <span><i className="dot dot-upcoming" /> Upcoming</span>
        <span><i className="dot dot-visited" /> Visited</span>
        {userPosition && <span><i className="dot dot-gps" /> You</span>}
        {currentStop && (
          <a
            className="map-ext-link"
            target="_blank"
            rel="noreferrer"
            href={`https://www.google.com/maps/search/?api=1&query=${currentStop.lat},${currentStop.lng}`}
          >
            Open in Google Maps ↗
          </a>
        )}
      </div>
    </section>
  );
}
