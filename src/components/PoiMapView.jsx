import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import boundaries from '../data/geo/peninsula-states.json';
import { REGIONS, regionById } from '../poi/geo.js';
import { countsByState, isStaff, pinKind, visiblePois, ROLES } from '../poi/access.js';
import { displayName } from '../poi/schema.js';
import { usePoiRuntime, setRole, DEMO_ROLES_ENABLED } from '../poi/runtime.js';
import { PoiCard, STATUS_META } from './PoiCard.jsx';
import { MapControls, computePolylineDistanceMeters } from './common/MapControls.jsx';

const PENINSULA_BOUNDS = L.latLngBounds([1.2, 99.6], [6.8, 104.6]);

const COPY = {
  en: {
    badge: 'MASTER MAP',
    title: 'Peninsular Malaysia Places',
    subtitle: 'Pins use verified coordinates only. Street map online; state boundaries offline.',
    publicHint: 'Public view – sign in as a driver in the itinerary builder for more',
    signedIn: (r) => `Signed in (${r})`,
    collect: '📋 Collect / review',
    itinerary: '🚐 Itinerary',
    close: '✕ Close',
    streetToggle: 'Street map',
    searchPlaceholder: 'Search name, tag, city…',
    allStates: 'All states',
    allCities: 'All cities',
    allCategories: 'All categories',
    allStatuses: 'All statuses',
    showAllStates: 'Show all states',
    findState: 'Find a state',
    typeState: 'Type a state name',
    placesCount: (n) => `Places (${n})`,
    noApproved: 'No approved places are published yet.',
    noPlacesStaff: 'No places yet. Open “Collect / review” to import the starter collection.',
    noMatches: 'No places match these filters.',
    approvedKey: 'Approved place',
    dashedRing: '⬚ dashed ring = coordinates not verified',
    fitPlaces: 'Fit places',
    ruler: 'Ruler',
    endRuler: 'End ruler',
    rulerHint: 'Tap points · Straight-line total:',
    undo: 'Undo',
    north: 'North up',
    zoom: 'Zoom',
    presets: { country: 'Country', district: 'District', city: 'City', walking: 'Walking', pin: 'Pin detail' },
    offlineNotice: 'Offline: state boundaries only — no street tiles loaded.'
  },
  zh: {
    badge: '全马地图',
    title: '马来西亚半岛景点地图',
    subtitle: '仅显示已验证坐标的地点。支持离线地理矢量地图。',
    publicHint: '游客视图 — 登录司机工作台可管理与采集地点',
    signedIn: (r) => `已登录 (${r})`,
    collect: '📋 采集 / 审核',
    itinerary: '🚐 行程编排',
    close: '✕ 关闭',
    streetToggle: '街道底图',
    searchPlaceholder: '搜索地点、标签、城市…',
    allStates: '全部州属',
    allCities: '全部城市',
    allCategories: '全部分类',
    allStatuses: '全部状态',
    showAllStates: '显示全部州属',
    findState: '查找州属',
    typeState: '输入州属名称',
    placesCount: (n) => `地点列表 (${n})`,
    noApproved: '目前尚未发布已审核的地点。',
    noPlacesStaff: '暂无地点，请打开“采集 / 审核”导入初始数据。',
    noMatches: '没有符合筛选条件的地点。',
    approvedKey: '已审核地点',
    dashedRing: '⬚ 虚线环 = 坐标尚未验证',
    fitPlaces: '适配地点',
    ruler: '测距尺',
    endRuler: '结束测距',
    rulerHint: '点击地图测距 · 直线总长:',
    undo: '撤销',
    north: '正北朝上',
    zoom: '缩放',
    presets: { country: '全国', district: '县区', city: '城市', walking: '步行', pin: '坐标细节' },
    offlineNotice: '离线矢量地图 — 未加载第三方街道瓦片。'
  }
};

function StateSummary({ id, counts, staff, lang }) {
  const r = regionById(id);
  const c = counts[r.en] || { total: 0, byStatus: staff ? { draft: 0, needs_review: 0, approved: 0, archived: 0 } : null };
  return (
    <div>
      <b>{r.en}</b> <span lang="zh">{r.zh}</span>
      <div>{c.total} {lang === 'zh' ? '个地点' : (c.total === 1 ? 'place' : 'places')}</div>
      {c.byStatus && (
        <div className="poi-muted">
          {['approved', 'needs_review', 'draft', 'archived'].map((s) => `${STATUS_META[s].label}: ${c.byStatus[s]}`).join(' · ')}
        </div>
      )}
    </div>
  );
}

export function PoiMapView({ onBack, onOpenCollect, onOpenOperator }) {
  const { role, pois, mutate } = usePoiRuntime();
  const staff = isStaff(role);
  const [lang, setLang] = useState('en');
  const [street, setStreet] = useState(() => navigator.onLine);
  const [tileError, setTileError] = useState(false);
  const [selState, setSelState] = useState(null);
  const [selPoi, setSelPoi] = useState(null);
  const [q, setQ] = useState('');
  const [stateQ, setStateQ] = useState('');
  const [fCat, setFCat] = useState('');
  const [fCity, setFCity] = useState('');
  const [fStatus, setFStatus] = useState('');
  const [fState, setFState] = useState('');
  const [measuring, setMeasuring] = useState(false);
  const [points, setPoints] = useState([]);

  const mapRoot = useRef(null);
  const mapRef = useRef(null);
  const geoLayerRef = useRef(null);
  const pinsLayerRef = useRef(null);
  const rulerLayerRef = useRef(null);
  const tileLayerRef = useRef(null);
  const stateLayersRef = useRef({});
  const handlersRef = useRef({});

  const copy = COPY[lang] || COPY.en;

  const counts = useMemo(() => countsByState(pois, role), [pois, role]);
  const visible = useMemo(() => visiblePois(pois, role), [pois, role]);
  const cats = useMemo(() => [...new Set(visible.map((p) => p.category).filter(Boolean))].sort(), [visible]);
  const cities = useMemo(() => [...new Set(visible.map((p) => p.location.city).filter(Boolean))].sort(), [visible]);

  const filtered = useMemo(() => visible.filter((p) => {
    const s = fState || (selState ? regionById(selState).en : '');
    if (s && p.location.state !== s) return false;
    if (fCat && p.category !== fCat) return false;
    if (fCity && p.location.city !== fCity) return false;
    if (fStatus && p.status !== fStatus) return false;
    if (q) {
      const hay = [p.names.en, p.names.zh, p.names.ms, ...p.aliases, ...p.tags, p.location.city].join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  }), [visible, selState, fState, fCat, fCity, fStatus, q]);

  const pinned = useMemo(() => filtered.filter((p) => pinKind(p, role) !== 'none'), [filtered, role]);
  const unpinned = filtered.filter((p) => pinKind(p, role) === 'none');

  function selectState(id) {
    setSelState(id);
    setSelPoi(null);
    setFState('');
    const layer = stateLayersRef.current[id];
    if (layer && mapRef.current) {
      mapRef.current.fitBounds(layer.getBounds(), { padding: [28, 28], maxZoom: 12 });
    }
  }

  function resetView() {
    setSelState(null);
    setSelPoi(null);
    mapRef.current?.fitBounds(PENINSULA_BOUNDS, { padding: [20, 20] });
  }

  function fitPlaces() {
    const m = mapRef.current;
    if (!m) return;
    const coords = pinned.map((p) => [p.location.lat, p.location.lng]);
    if (coords.length > 0) {
      m.fitBounds(L.latLngBounds(coords), { padding: [36, 48], maxZoom: 16 });
    } else if (selState && stateLayersRef.current[selState]) {
      m.fitBounds(stateLayersRef.current[selState].getBounds(), { padding: [28, 28], maxZoom: 12 });
    } else {
      m.fitBounds(PENINSULA_BOUNDS, { padding: [20, 20] });
    }
  }

  handlersRef.current = { measuring, selectState };

  // Initialize georeferenced Leaflet map once
  useEffect(() => {
    const m = L.map(mapRoot.current, {
      zoomControl: true,
      attributionControl: true,
      minZoom: 5,
      maxZoom: 19
    });
    m.fitBounds(PENINSULA_BOUNDS, { padding: [16, 16] });
    mapRef.current = m;

    L.control.scale({ position: 'bottomright', metric: true, imperial: false, maxWidth: 110 }).addTo(m);

    const geoLayer = L.geoJSON(boundaries, {
      style: () => ({
        className: 'poi-state',
        color: '#ffffff',
        weight: 1.5,
        fillColor: '#7cc576',
        fillOpacity: 0.9
      }),
      onEachFeature: (feature, layer) => {
        const id = feature?.properties?.id;
        if (id) stateLayersRef.current[id] = layer;
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          if (handlersRef.current.measuring) {
            setPoints((old) => [...old, e.latlng]);
            return;
          }
          if (id) handlersRef.current.selectState(id);
        });
      }
    }).addTo(m);
    geoLayerRef.current = geoLayer;

    pinsLayerRef.current = L.layerGroup().addTo(m);
    rulerLayerRef.current = L.layerGroup().addTo(m);

    m.on('click', (e) => {
      if (handlersRef.current.measuring) {
        setPoints((old) => [...old, e.latlng]);
      }
    });

    const ro = new ResizeObserver(() => m.invalidateSize());
    if (mapRoot.current) ro.observe(mapRoot.current);

    return () => {
      ro.disconnect();
      m.remove();
      mapRef.current = null;
    };
  }, []);

  // Optional free OpenStreetMap street tiles
  useEffect(() => {
    const m = mapRef.current;
    if (!m) return;
    setTileError(false);
    if (tileLayerRef.current) {
      tileLayerRef.current.remove();
      tileLayerRef.current = null;
    }
    if (street) {
      const t = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
        updateWhenIdle: true,
        keepBuffer: 0
      });
      t.on('tileerror', () => setTileError(true));
      t.addTo(m);
      tileLayerRef.current = t;
    }
      }, [street]);

  useEffect(() => { geoLayerRef.current?.setStyle({ fillOpacity: street && !tileError ? 0.06 : 0.18 }); }, [street, tileError]);

  // Highlight selected state polygon
  useEffect(() => {
    Object.entries(stateLayersRef.current).forEach(([id, layer]) => {
      const isSelected = selState === id;
      layer.setStyle({
        fillColor: isSelected ? '#f4b400' : '#7cc576',
        weight: isSelected ? 2.5 : 1.5
      });
    });
  }, [selState]);

  // Render georeferenced POI markers
  useEffect(() => {
    const l = pinsLayerRef.current;
    if (!l) return;
    l.clearLayers();
    pinned.forEach((p) => {
      const meta = STATUS_META[p.status] || STATUS_META.approved;
      const unconfirmed = pinKind(p, role) === 'unconfirmed';
      const icon = L.divIcon({
        className: 'poi-pin',
        html: `<span style="display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:${meta.color};color:#fff;border:2px solid #fff;font-size:12px;box-shadow:0 2px 6px rgba(0,0,0,.35);${unconfirmed ? 'outline:2px dashed #111;' : ''}">${meta.shape}</span>`,
        iconSize: [24, 24],
        iconAnchor: [12, 12]
      });
      const marker = L.marker([p.location.lat, p.location.lng], {
        icon,
        keyboard: true,
        title: displayName(p, lang)
      });
      marker.bindTooltip(displayName(p, lang));
      marker.on('click', (e) => {
        L.DomEvent.stopPropagation(e);
        if (handlersRef.current.measuring) {
          setPoints((old) => [...old, L.latLng(p.location.lat, p.location.lng)]);
          return;
        }
        setSelPoi(p.id);
      });
      marker.addTo(l);
    });
  }, [pinned, role, lang]);

  // Render geodesic multi-point ruler overlay
  useEffect(() => {
    const l = rulerLayerRef.current;
    if (!l) return;
    l.clearLayers();
    if (points.length > 1) {
      L.polyline(points, { color: '#175ba7', dashArray: '7 6', weight: 3, interactive: false }).addTo(l);
    }
    points.forEach((p) => L.circleMarker(p, { radius: 5, color: '#175ba7', fillOpacity: 1, interactive: false }).addTo(l));
  }, [points]);

  const rulerDistanceMeters = computePolylineDistanceMeters(points);
  const stateMatches = REGIONS.filter((r) => !stateQ || `${r.en} ${r.zh}`.toLowerCase().includes(stateQ.toLowerCase()));
  const poiSel = selPoi && visible.find((p) => p.id === selPoi);

  return (
    <div className="poi-screen">
      <header className="poi-top">
        <div>
          <span className="operator-badge">{copy.badge}</span>
          <h1>{copy.title}</h1>
          <p className="poi-muted">{copy.subtitle}</p>
        </div>
        <div className="poi-top-actions">
          {DEMO_ROLES_ENABLED ? (
            <>
              <label className="poi-muted" htmlFor="role-sel">Viewing as (dev-only demo switch)</label>
              <select id="role-sel" className="form-input" value={role} onChange={(e) => { setRole(e.target.value); setSelPoi(null); }}>
                {ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </>
          ) : (
            <span className="poi-muted" data-testid="poi-role-label">
              {role === 'passenger' ? copy.publicHint : copy.signedIn(role)}
            </span>
          )}
          <div className="poi-btnrow">
            <button type="button" className="btn-secondary" onClick={() => setLang(lang === 'en' ? 'zh' : 'en')}>
              {lang === 'en' ? '中文' : 'English'}
            </button>
            <button type="button" className="btn-secondary" aria-pressed={street} onClick={() => setStreet((v) => !v)}>
              {copy.streetToggle}
            </button>
            {staff && <button type="button" className="btn-secondary" onClick={onOpenCollect}>{copy.collect}</button>}
            {staff && <button type="button" className="btn-secondary" onClick={onOpenOperator}>{copy.itinerary}</button>}
            <button type="button" className="btn-subtle" onClick={onBack}>{copy.close}</button>
          </div>
        </div>
      </header>

      <div className="poi-filters" role="search">
        <input className="form-input" type="search" aria-label="Search places" placeholder={copy.searchPlaceholder} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="form-input" aria-label="Filter by state" value={fState} onChange={(e) => { setFState(e.target.value); setSelState(null); }}>
          <option value="">{copy.allStates}</option>{REGIONS.map((r) => <option key={r.id} value={r.en}>{lang === 'zh' ? `${r.zh} (${r.en})` : r.en}</option>)}
        </select>
        <select className="form-input" aria-label="Filter by city" value={fCity} onChange={(e) => setFCity(e.target.value)}>
          <option value="">{copy.allCities}</option>{cities.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className="form-input" aria-label="Filter by category" value={fCat} onChange={(e) => setFCat(e.target.value)}>
          <option value="">{copy.allCategories}</option>{cats.map((c) => <option key={c}>{c}</option>)}
        </select>
        {staff && (
          <select className="form-input" aria-label="Filter by status" value={fStatus} onChange={(e) => setFStatus(e.target.value)}>
            <option value="">{copy.allStatuses}</option>{Object.entries(STATUS_META).map(([s, m]) => <option key={s} value={s}>{m.label}</option>)}
          </select>
        )}
      </div>

      <div className="poi-layout">
        <section className="poi-mapcol" aria-label="Map of Peninsular Malaysia">
          <div className="poi-map-wrap poi-leaflet-wrap">
            <div ref={mapRoot} className="poi-leaflet-canvas" aria-label="Georeferenced Peninsular Malaysia map" />
            <MapControls
              onFit={fitPlaces}
              fitLabel={copy.fitPlaces}
              onZoomSelect={(z) => mapRef.current?.setZoom(z)}
              zoomPlaceholder={copy.zoom}
              measuring={measuring}
              onToggleRuler={() => { setMeasuring((v) => !v); setPoints([]); }}
              rulerLabel={copy.ruler}
              endRulerLabel={copy.endRuler}
              pointsCount={points.length}
              distanceMeters={rulerDistanceMeters}
              onUndoPoint={() => setPoints((v) => v.slice(0, -1))}
              northLabel={copy.north}
              rulerHint={copy.rulerHint}
              undoLabel={copy.undo}
              presetLabels={copy.presets}
            />
            {!street && <div className="map-local-label">{copy.offlineNotice}</div>}
            {street && tileError && <div role="status" className="map-local-label">Street detail unavailable. Only state boundaries and verified pins are shown.</div>}
          </div>
          <div className="poi-legend" aria-label="Map key">
            {staff ? Object.entries(STATUS_META).map(([s, m]) => <span key={s}><b style={{ color: m.color }} aria-hidden="true">{m.shape}</b> {m.label}</span>) : <span><b style={{ color: STATUS_META.approved.color }} aria-hidden="true">●</b> {copy.approvedKey}</span>}
            {staff && <span>{copy.dashedRing}</span>}
          </div>
          <p className="poi-muted poi-attr">{boundaries.metadata.attribution}</p>
        </section>

        <aside className="poi-side">
          {selState && (
            <div className="poi-selected" role="status">
              <StateSummary id={selState} counts={counts} staff={staff} lang={lang} />
              <button type="button" className="btn-subtle" onClick={resetView}>{copy.showAllStates}</button>
            </div>
          )}
          <label className="form-label" htmlFor="state-search">{copy.findState}</label>
          <input id="state-search" className="form-input" type="search" placeholder={copy.typeState} value={stateQ} onChange={(e) => setStateQ(e.target.value)} />
          <ul className="poi-statelist" aria-label="States and federal territories">
            {stateMatches.map((r) => (
              <li key={r.id}>
                <button type="button" className={selState === r.id ? 'on' : ''} onClick={() => selectState(r.id)}>
                  {r.en} <span lang="zh">{r.zh}</span> <span className="poi-count">{counts[r.en]?.total || 0}</span>
                </button>
              </li>
            ))}
          </ul>
          {counts.__unknown__ && <p className="poi-muted">{counts.__unknown__.total} place(s) have no state yet.</p>}

          {poiSel && <PoiCard poi={poiSel} role={role} lang={lang} onClose={() => setSelPoi(null)} onChange={() => mutate(() => {})} />}

          <h3>{copy.placesCount(filtered.length)}</h3>
          {unpinned.length > 0 && <p className="poi-muted">{unpinned.length} without an exact verified pin are listed below, not drawn on the map.</p>}
          {filtered.length === 0 && (
            <p className="poi-muted">
              {visible.length === 0 ? (staff ? copy.noPlacesStaff : copy.noApproved) : copy.noMatches}
            </p>
          )}
          <ul className="poi-list">
            {filtered.slice(0, 200).map((p) => (
              <li key={p.id}>
                <button type="button" onClick={() => setSelPoi(p.id)}>
                  {staff && <span style={{ color: STATUS_META[p.status].color }} aria-hidden="true">{STATUS_META[p.status].shape} </span>}
                  {displayName(p, lang)}{' '}
                  <span className="poi-muted">
                    {p.location.state || 'state unknown'}
                    {pinKind(p, role) === 'none' ? ' · no exact pin' : pinKind(p, role) === 'unconfirmed' ? ' · pin unverified' : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>
      </div>
    </div>
  );
}
