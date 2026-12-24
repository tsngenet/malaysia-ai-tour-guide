import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../styles/journeyMap.css';
import {
  OSM_TILE_URL,
  OSM_ATTRIBUTION,
  ROUTE_ROAD_LABEL,
  ROUTE_FALLBACK_LABEL,
  formatRouteDistanceLabel,
  polylineLengthMeters,
  normalizeStops,
  clusterStops,
  polylineForStops,
  normalizeMapRoute,
  routeCacheKey,
  toCoordinate,
  pickLocalized,
  vehicleFreshness,
  interpolatePosition,
  stopState
} from '../lib/mapModel.js';
import { speakText, stopSpeaking, ttsLangFor } from '../lib/voice.js';

const DEFAULT_CENTER = [4.2105, 101.9758];
const ROUTE_STORAGE_PREFIX = 'maig_route_v2_';

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[ch]));
}

function applyVehicleHeading(marker, heading) {
  const el = marker?.getElement?.();
  const arrow = el?.querySelector?.('.maig-vehicle__arrow');
  if (arrow) arrow.style.transform = `rotate(${Number.isFinite(heading) ? heading : 0}deg)`;
}

function readCachedRoute(key) {
  try {
    const raw = window.localStorage.getItem(ROUTE_STORAGE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const geometry = normalizeMapRoute(parsed?.geometry);
    return geometry.length >= 2 ? geometry : null;
  } catch {
    return null;
  }
}

function writeCachedRoute(key, geometry) {
  try {
    window.localStorage.setItem(
      ROUTE_STORAGE_PREFIX + key,
      JSON.stringify({ geometry, savedAt: Date.now() })
    );
  } catch {
    // Storage may be unavailable (private mode / quota); routing still works.
  }
}

export function JourneyMap({
  stops = [],
  currentIndex = 0,
  language = 'en',
  userPosition = null,
  gpsStatus = 'idle',
  vehicle = null,
  showDriver = true,
  vehicleError = null,
  onAskAi,
  onSelectStop,
  onRequestGps,
  resolveAttraction,
  mapTestId = 'journey-map',
  className = '',
  compact = false
}) {
  const wrapperRef = useRef(null);
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const markersLayerRef = useRef(null);
  const routeLayerRef = useRef(null);
  const userLayerRef = useRef(null);
  const vehicleMarkerRef = useRef(null);
  const vehiclePosRef = useRef(null);
  const animationRef = useRef(null);

  const [zoom, setZoom] = useState(7);
  const [selectedId, setSelectedId] = useState(null);
  const [tileError, setTileError] = useState(false);
  const [offline, setOffline] = useState(
    typeof navigator !== 'undefined' && navigator.onLine === false
  );
  const [fullscreen, setFullscreen] = useState(false);
  const [fauxFullscreen, setFauxFullscreen] = useState(false);
  const [followVehicle, setFollowVehicle] = useState(false);
  const [speakingId, setSpeakingId] = useState(null);
  const [imageFailedFor, setImageFailedFor] = useState(null);
  const [now, setNow] = useState(() => Date.now());
  const [route, setRoute] = useState({
    coords: [],
    source: 'fallback',
    loading: true
  });

  const normalized = useMemo(
    () => normalizeStops(stops, resolveAttraction),
    [stops, resolveAttraction]
  );
  const validStops = useMemo(
    () => normalized.filter((s) => s.hasCoordinates),
    [normalized]
  );
  const missingStops = useMemo(
    () => normalized.filter((s) => !s.hasCoordinates),
    [normalized]
  );
  const userCoord = useMemo(() => {
    const c = toCoordinate(userPosition);
    if (!c) return null;
    const accuracy =
      (userPosition && userPosition.coords && Number(userPosition.coords.accuracy)) ||
      (userPosition && Number(userPosition.accuracy)) ||
      0;
    return { ...c, accuracy: accuracy || 0 };
  }, [userPosition]);
  const freshness = useMemo(() => vehicleFreshness(vehicle, now), [vehicle, now]);
  const selectedStop = useMemo(
    () => (selectedId ? normalized.find((s) => s.id === selectedId) || null : null),
    [selectedId, normalized]
  );
  const currentStop = normalized[currentIndex] || null;

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const updateOnline = () => setOffline(navigator.onLine === false);
    updateOnline();
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  // Map initialisation (once).
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const map = L.map(containerRef.current, {
      zoomControl: false,
      attributionControl: true,
      minZoom: 4,
      maxZoom: 19,
      worldCopyJump: true
    }).setView(DEFAULT_CENTER, 7);
    const tiles = L.tileLayer(OSM_TILE_URL, {
      maxZoom: 19,
      attribution: OSM_ATTRIBUTION
    });
    // Track failed tiles still in the layer, not the most recent response.
    const failedTiles = new Set();
    tiles.on('tileerror', ({ tile }) => {
      failedTiles.add(tile);
      setTileError(true);
    });
    const clearTileFailure = ({ tile }) => {
      if (failedTiles.delete(tile)) setTileError(failedTiles.size > 0);
    };
    tiles.on('tileload tileunload tileabort', clearTileFailure);
    tiles.addTo(map);
    map.on('zoomend', () => setZoom(map.getZoom()));
    mapRef.current = map;

    const onFullscreenChange = () =>
      setFullscreen(document.fullscreenElement === wrapperRef.current);
    document.addEventListener('fullscreenchange', onFullscreenChange);

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      map.remove();
      mapRef.current = null;
      markersLayerRef.current = null;
      routeLayerRef.current = null;
      userLayerRef.current = null;
      vehicleMarkerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (fullscreen || fauxFullscreen) {
      const t = setTimeout(() => mapRef.current?.invalidateSize(), 60);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [fullscreen, fauxFullscreen]);

  // Fit the route when the itinerary or fullscreen state changes.
  const boundsKey = validStops
    .map((s) => `${s.lat.toFixed(4)},${s.lng.toFixed(4)}`)
    .join('|');
  useEffect(() => {
    const map = mapRef.current;
    if (!map || validStops.length === 0 || followVehicle) return;
    const t = setTimeout(() => {
      map.invalidateSize();
      if (validStops.length === 1) {
        map.setView([validStops[0].lat, validStops[0].lng], 13);
      } else {
        map.fitBounds(
          L.latLngBounds(validStops.map((s) => [s.lat, s.lng])),
          { padding: [42, 42], maxZoom: 12 }
        );
      }
    }, 30);
    return () => clearTimeout(t);
  }, [boundsKey, followVehicle, fullscreen, fauxFullscreen]);

  // Road-following route via the server proxy; labelled straight-line fallback.
  useEffect(() => {
    const points = validStops.map((s) => [s.lat, s.lng]);
    const fallback = polylineForStops(validStops);
    if (fallback.length < 2) {
      setRoute({ coords: fallback, source: 'fallback', loading: false });
      return undefined;
    }
    const key = routeCacheKey(validStops);
    const cached = readCachedRoute(key);
    if (cached) {
      setRoute({ coords: cached, source: 'road', loading: false });
      return undefined;
    }
    setRoute({ coords: fallback, source: 'fallback', loading: true });
    if (offline || typeof fetch !== 'function') {
      setRoute({ coords: fallback, source: 'fallback', loading: false });
      return undefined;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setRoute({ coords: fallback, source: 'fallback', loading: false });
    }, 12000);
    fetch('/api/route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points }),
      signal: controller.signal
    })
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error('route-unavailable'))))
      .then((data) => {
        if (controller.signal.aborted) return;
        const geometry = normalizeMapRoute(data?.geometry);
        if (geometry.length >= 2) {
          writeCachedRoute(key, geometry);
          setRoute({ coords: geometry, source: 'road', loading: false });
        } else {
          setRoute({ coords: fallback, source: 'fallback', loading: false });
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setRoute({ coords: fallback, source: 'fallback', loading: false });
        }
      })
      .finally(() => clearTimeout(timer));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [boundsKey, offline]);

  // Route polyline layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (routeLayerRef.current) {
      routeLayerRef.current.remove();
      routeLayerRef.current = null;
    }
    if (!route.coords || route.coords.length < 2) return;
    const isRoad = route.source === 'road';
    routeLayerRef.current = L.polyline(route.coords, {
      color: isRoad ? '#c2410c' : '#64748b',
      weight: isRoad ? 5 : 3,
      opacity: isRoad ? 0.9 : 0.85,
      dashArray: isRoad ? null : '8 10',
      lineJoin: 'round',
      lineCap: 'round'
    }).addTo(map);
  }, [route.coords, route.source]);

  // Numbered POI markers, clustered when overlapping at the current zoom.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    if (markersLayerRef.current) markersLayerRef.current.remove();
    const group = L.layerGroup().addTo(map);
    markersLayerRef.current = group;

    const pinnedIds = [];
    if (currentStop) pinnedIds.push(currentStop.id);
    if (selectedStop) pinnedIds.push(selectedStop.id);
    const clusters = clusterStops(validStops, zoom, { thresholdPx: 64, pinnedIds });

    clusters.forEach((cluster) => {
      if (cluster.count === 1) {
        const stop = validStops.find((s) => s.id === cluster.stopIds[0]);
        if (!stop) return;
        const state = stopState(stop.order, currentIndex);
        const selected = selectedId === stop.id;
        const html = `<div class="maig-pin maig-pin--${state}${selected ? ' maig-pin--selected' : ''}" data-stop-index="${stop.order}" data-stop-id="${escapeHtml(stop.id)}"><span>${stop.number}</span></div>`;
        const marker = L.marker([stop.lat, stop.lng], {
          icon: L.divIcon({
            className: 'maig-pin-wrap',
            html,
            iconSize: [34, 34],
            iconAnchor: [17, 34]
          }),
          title: `${stop.number}. ${stop.title}`,
          keyboard: true,
          riseOnHover: true
        }).addTo(group);
        marker.bindTooltip(escapeHtml(`${stop.number}. ${stop.title}`), {
          direction: 'top',
          offset: [0, -28]
        });
        marker.on('click', () => {
          setSelectedId(stop.id);
          setFollowVehicle(false);
          onSelectStop?.(stop, stop.order);
        });
      } else {
        const html = `<div class="maig-cluster" data-cluster-count="${cluster.count}"><span class="maig-cluster__count">${cluster.count}</span><span class="maig-cluster__hint">stops</span></div>`;
        const marker = L.marker([cluster.lat, cluster.lng], {
          icon: L.divIcon({
            className: 'maig-cluster-wrap',
            html,
            iconSize: [48, 48],
            iconAnchor: [24, 24]
          }),
          title: `${cluster.count} nearby stops — zoom in`,
          keyboard: true
        }).addTo(group);
        marker.on('click', () => {
          const pts = cluster.stopIds
            .map((id) => validStops.find((s) => s.id === id))
            .filter(Boolean);
          if (pts.length > 1) {
            map.fitBounds(
              L.latLngBounds(pts.map((s) => [s.lat, s.lng])),
              { padding: [64, 64], maxZoom: 16 }
            );
          }
        });
      }
    });
    return () => {
      group.remove();
    };
  }, [zoom, validStops, currentIndex, selectedId, currentStop, onSelectStop]);

  // Passenger GPS marker (blue dot), distinct from the driver vehicle marker.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (userLayerRef.current) {
      userLayerRef.current.remove();
      userLayerRef.current = null;
    }
    if (!userCoord) return;
    const group = L.layerGroup().addTo(map);
    if (userCoord.accuracy > 0) {
      L.circle([userCoord.lat, userCoord.lng], {
        radius: Math.min(500, Math.max(20, userCoord.accuracy)),
        color: '#2563eb',
        weight: 1,
        fillColor: '#2563eb',
        fillOpacity: 0.08
      }).addTo(group);
    }
    L.marker([userCoord.lat, userCoord.lng], {
      icon: L.divIcon({
        className: 'maig-user-wrap',
        html: '<div class="maig-user-dot" data-testid="passenger-gps-marker" title="Your location (passenger GPS)"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11]
      }),
      zIndexOffset: 600,
      interactive: false,
      keyboard: false
    }).addTo(group);
    userLayerRef.current = group;
  }, [userCoord]);

  // Driver vehicle marker with smooth interpolation and heading.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const fresh = vehicleFreshness(vehicle, Date.now());
    const target = fresh.vehicle;
    if (!target || fresh.state === 'lost') {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      if (vehicleMarkerRef.current) {
        vehicleMarkerRef.current.remove();
        vehicleMarkerRef.current = null;
        vehiclePosRef.current = null;
      }
      return;
    }
    if (!vehicleMarkerRef.current) {
      const html = '<div class="maig-vehicle" data-testid="driver-vehicle-marker" title="Driver vehicle (driver GPS)"><span class="maig-vehicle__arrow"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 21l8-4 8 4z"/></svg></span></div>';
      const marker = L.marker([target.lat, target.lng], {
        icon: L.divIcon({
          className: 'maig-vehicle-wrap',
          html,
          iconSize: [40, 40],
          iconAnchor: [20, 20]
        }),
        zIndexOffset: 800,
        interactive: false,
        keyboard: false
      }).addTo(map);
      vehicleMarkerRef.current = marker;
      vehiclePosRef.current = { lat: target.lat, lng: target.lng, heading: target.heading };
      applyVehicleHeading(marker, target.heading);
      return;
    }
    const marker = vehicleMarkerRef.current;
    const from = vehiclePosRef.current || { lat: target.lat, lng: target.lng, heading: target.heading };
    if (animationRef.current) cancelAnimationFrame(animationRef.current);
    const startTime = performance.now();
    const duration = 900;
    const step = (t) => {
      const k = Math.min(1, (t - startTime) / duration);
      const pos = interpolatePosition({ ...from, heading: from.heading }, { ...target, heading: target.heading }, k);
      if (pos) {
        vehiclePosRef.current = pos;
        marker.setLatLng([pos.lat, pos.lng]);
        applyVehicleHeading(marker, pos.heading);
      }
      if (k < 1) animationRef.current = requestAnimationFrame(step);
    };
    animationRef.current = requestAnimationFrame(step);
    return () => {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
    };
  }, [vehicle]);

  useEffect(() => {
    const marker = vehicleMarkerRef.current;
    if (!marker) return;
    if (freshness.state === 'lost' || freshness.state === 'none') {
      if (animationRef.current) cancelAnimationFrame(animationRef.current);
      marker.remove();
      vehicleMarkerRef.current = null;
      vehiclePosRef.current = null;
      return;
    }
    const el = marker.getElement();
    if (el) {
      el.classList.toggle('is-stale', freshness.state === 'stale');
      el.classList.toggle('is-weak', freshness.weakSignal);
    }
  }, [freshness.state, freshness.weakSignal]);

  useEffect(() => {
    if (!followVehicle) return;
    const fresh = vehicleFreshness(vehicle, Date.now());
    if (!fresh.vehicle || fresh.state === 'lost') return;
    const map = mapRef.current;
    if (!map) return;
    map.setView([fresh.vehicle.lat, fresh.vehicle.lng], Math.max(map.getZoom(), 15), {
      animate: true
    });
  }, [followVehicle, freshness.vehicle?.lat, freshness.vehicle?.lng, freshness.state]);

  const fitRoute = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setFollowVehicle(false);
    const points = route.coords.length >= 2 ? route.coords : validStops.map((s) => [s.lat, s.lng]);
    if (points.length === 0) {
      map.setView(DEFAULT_CENTER, 7);
    } else if (points.length === 1) {
      map.setView(points[0], 13);
    } else {
      map.fitBounds(L.latLngBounds(points), { padding: [42, 42], maxZoom: 12 });
    }
  }, [route.coords, validStops]);

  const focusCurrent = useCallback(() => {
    if (!currentStop || !currentStop.hasCoordinates) return;
    setFollowVehicle(false);
    setSelectedId(currentStop.id);
    mapRef.current?.setView([currentStop.lat, currentStop.lng], 15, { animate: true });
  }, [currentStop]);

  const recenter = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    setFollowVehicle(false);
    const pts = [];
    if (userCoord) pts.push([userCoord.lat, userCoord.lng]);
    if (freshness.vehicle) pts.push([freshness.vehicle.lat, freshness.vehicle.lng]);
    if (pts.length === 0) {
      fitRoute();
      return;
    }
    if (pts.length === 1) map.setView(pts[0], 15);
    else map.fitBounds(L.latLngBounds(pts), { padding: [48, 48], maxZoom: 15 });
  }, [userCoord, freshness.vehicle, fitRoute]);

  const centerOnFix = useRef(false);
  useEffect(() => {
    if (!centerOnFix.current || !userCoord || !mapRef.current) return;
    centerOnFix.current = false;
    mapRef.current.setView([userCoord.lat, userCoord.lng], 15);
  }, [userCoord]);

  const locateMe = useCallback(() => {
    if (userCoord && mapRef.current) {
      mapRef.current.setView([userCoord.lat, userCoord.lng], 15);
      return;
    }
    centerOnFix.current = true;
    onRequestGps?.();
  }, [userCoord, onRequestGps]);

  const toggleFullscreen = useCallback(async () => {
    const el = wrapperRef.current;
    if (!el) return;
    try {
      if (document.fullscreenElement === el) {
        await document.exitFullscreen();
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else {
        setFauxFullscreen((v) => !v);
      }
    } catch {
      setFauxFullscreen((v) => !v);
    }
  }, []);

  const narrate = useCallback(
    (stop) => {
      const story = pickLocalized(stop.stories, language, stop.story) ||
        pickLocalized(stop.titles, language, stop.title);
      if (!story) return;
      if (speakingId === stop.id) {
        stopSpeaking();
        setSpeakingId(null);
        return;
      }
      setSpeakingId(stop.id);
      const ok = speakText(story, language, {
        onEnd: () => setSpeakingId((cur) => (cur === stop.id ? null : cur))
      });
      if (!ok) setSpeakingId(null);
    },
    [language, speakingId]
  );

  useEffect(() => {
    if (!selectedStop) setImageFailedFor(null);
  }, [selectedStop]);

  const isFull = fullscreen || fauxFullscreen;
  const routeLabel = route.loading
    ? 'Loading road route…'
    : route.coords?.length >= 2
      ? formatRouteDistanceLabel(polylineLengthMeters(route.coords), route.source === 'road')
      : route.source === 'road'
        ? ROUTE_ROAD_LABEL
        : ROUTE_FALLBACK_LABEL;
  const showTileNotice = offline || tileError;
  const selectedTitle = selectedStop
    ? pickLocalized(selectedStop.titles, language, selectedStop.title)
    : '';
  const selectedStory = selectedStop
    ? pickLocalized(selectedStop.stories, language, selectedStop.story)
    : '';
  const hasVehicle = Boolean(freshness.vehicle);

  return (
    <section
      ref={wrapperRef}
      className={`journey-map${isFull ? ' journey-map--fullscreen' : ''}${compact ? ' journey-map--compact' : ''} ${className}`.trim()}
      data-testid={`${mapTestId}-section`}
    >
      <div
        ref={containerRef}
        className="passenger-map-canvas journey-map__canvas"
        data-testid={mapTestId}
        role="application"
        aria-label="Interactive tour map"
      />

      <div className="journey-map__status-stack" aria-live="polite">
        <div
          className={`map-route-label journey-map__route-label${route.source === 'road' ? ' journey-map__route-label--road' : ' journey-map__route-label--fallback'}`}
          data-testid="route-source-label"
          data-route-source={route.source}
        >
          {routeLabel}
        </div>
        {hasVehicle && (
          <div
            className={`journey-map__vehicle-status journey-map__vehicle-status--${freshness.state}${freshness.weakSignal ? ' is-weak' : ''}`}
            data-testid="vehicle-status"
            role="status"
          >
            {freshness.label}
          </div>
        )}
        {vehicleError && (
          <div className="journey-map__vehicle-status journey-map__vehicle-status--error" role="status">
            Driver location unavailable — reconnecting…
          </div>
        )}
        {showTileNotice && (
          <div className="map-offline-banner" data-testid="passenger-map-offline-notice" role="status">
            {offline ? 'Offline' : 'Missing street map tiles'} — pins and saved routes still work.
          </div>
        )}
        {gpsStatus === 'requesting' && <div className="journey-map__gps-note" role="status">Finding your location…</div>}
        {gpsStatus === 'unavailable' && <div className="journey-map__gps-note" role="status">Location unavailable. Tap Me to retry.</div>}
        {gpsStatus === 'denied' && (
          <div className="journey-map__gps-note" role="status">
            GPS denied — showing the itinerary map without your position.
          </div>
        )}
        {missingStops.length > 0 && (
          <div className="journey-map__missing" data-testid="missing-coordinates-notice">
            {missingStops.length} {missingStops.length === 1 ? 'stop has' : 'stops have'} no coordinates
            and {missingStops.length === 1 ? 'is' : 'are'} shown only in the itinerary list.
          </div>
        )}
      </div>

      <div className="journey-map__controls" role="toolbar" aria-label="Map controls">
        <button
          type="button"
          className="map-tool-btn"
          aria-label="Zoom in"
          onClick={() => mapRef.current?.zoomIn()}
        >
          +
        </button>
        <button
          type="button"
          className="map-tool-btn"
          aria-label="Zoom out"
          onClick={() => mapRef.current?.zoomOut()}
        >
          −
        </button>
        <button
          type="button"
          className="map-tool-btn"
          aria-label="Fit route"
          data-testid="map-fit-route"
          onClick={fitRoute}
        >
          Fit
        </button>
        <button
          type="button"
          className="map-tool-btn"
          aria-label="Current stop"
          data-testid="map-current-stop"
          disabled={!currentStop || !currentStop.hasCoordinates}
          onClick={focusCurrent}
        >
          Stop
        </button>
        <select
          className="map-zoom-select"
          aria-label="Map zoom preset"
          defaultValue=""
          onChange={(e) => {
            const next = Number(e.target.value);
            if (Number.isFinite(next) && mapRef.current) mapRef.current.setZoom(next);
          }}
        >
          <option value="" disabled>
            Zoom
          </option>
          <option value="6">Country</option>
          <option value="10">District</option>
          <option value="13">City</option>
          <option value="16">Walking</option>
          <option value="18">Pin detail</option>
        </select>
        <button
          type="button"
          className="map-tool-btn"
          aria-label="Recenter on me or vehicle"
          data-testid="map-recenter"
          onClick={recenter}
        >
          Recenter
        </button>
        <button
          type="button"
          className="map-tool-btn"
          aria-label="Go to my location"
          data-testid="map-my-location"
          onClick={locateMe}
        >
          Me
        </button>
        {showDriver && <button
          type="button"
          className={`map-tool-btn${followVehicle ? ' is-active' : ''}`}
          aria-label="Follow driver vehicle"
          aria-pressed={followVehicle}
          data-testid="map-follow-vehicle"
          disabled={!hasVehicle || freshness.state === 'lost'}
          onClick={() => setFollowVehicle((v) => !v)}
        >
          Follow
        </button>}
        <button
          type="button"
          className="map-tool-btn"
          aria-label={isFull ? 'Exit fullscreen map' : 'Fullscreen map'}
          data-testid="map-fullscreen"
          onClick={toggleFullscreen}
        >
          {isFull ? 'Exit' : 'Full'}
        </button>
      </div>

      <div className="journey-map__legend" aria-label="Map legend">
        <span className="journey-map__legend-item journey-map__legend-item--current">
          {currentStop ? `Current: ${currentStop.number}. ${pickLocalized(currentStop.titles, language, currentStop.title)}` : 'Current stop'}
        </span>
        {showDriver && <span className="journey-map__legend-item journey-map__legend-item--vehicle">
          Driver vehicle
        </span>}
        <span className="journey-map__legend-item journey-map__legend-item--user">
          Your GPS
        </span>
      </div>

      {selectedStop && (
        <section
          className="maig-poi-sheet"
          data-testid="poi-sheet"
          aria-label={selectedTitle}
        >
          <header className="maig-poi-sheet__head">
            <div>
              <span className={`maig-poi-badge maig-poi-badge--${stopState(selectedStop.order, currentIndex)}`}>
                Stop {selectedStop.number} · {stopState(selectedStop.order, currentIndex)}
              </span>
              <h3>{selectedTitle}</h3>
            </div>
            <button
              type="button"
              className="map-tool-btn"
              aria-label="Close attraction details"
              onClick={() => {
                stopSpeaking();
                setSpeakingId(null);
                setSelectedId(null);
              }}
            >
              ×
            </button>
          </header>
          {selectedStop.imageUrl && imageFailedFor !== selectedStop.id && (
            <img
              src={selectedStop.imageUrl}
              alt={selectedTitle}
              className="maig-poi-sheet__image"
              loading="lazy"
              onError={() => setImageFailedFor(selectedStop.id)}
            />
          )}
          <p className="maig-poi-sheet__story">
            {selectedStory || selectedStop.shortIntro || 'Narration will load when you arrive.'}
          </p>
          <div className="maig-poi-sheet__actions">
            <button type="button" className="map-tool-btn" onClick={() => narrate(selectedStop)}>
              {speakingId === selectedStop.id ? 'Stop narration' : 'Listen'}
            </button>
            {onAskAi && (
              <button
                type="button"
                className="map-tool-btn"
                onClick={() => {
                  stopSpeaking();
                  setSpeakingId(null);
                  onAskAi(selectedStop);
                }}
              >
                Ask AI
              </button>
            )}
            {selectedStop.hasCoordinates && (
              <button
                type="button"
                className="map-tool-btn"
                onClick={() => {
                  setFollowVehicle(false);
                  mapRef.current?.setView([selectedStop.lat, selectedStop.lng], 16, { animate: true });
                }}
              >
                Center
              </button>
            )}
          </div>
        </section>
      )}
    </section>
  );
}
