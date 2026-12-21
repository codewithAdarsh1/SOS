// screens/MapScreen.jsx — Dynamic OSM Safe Places + Real Street-Level OSRM Walking Evacuation Routes
import { useEffect, useState, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { MapContainer, TileLayer, Marker, Popup, Polyline, Circle, useMap, ZoomControl } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { NavigationArrow, Crosshair, MapPin, ShieldCheck, ArrowsClockwise, MagnifyingGlass } from '@phosphor-icons/react';
import { useAppState } from '../store.js';
import api from '../api.js';
import { useSearchParams } from 'react-router-dom';
import {
  haversineMetres, formatDistance, compassDirection, localizedName, parseRouteLine,
} from '../utils/alerts.js';

const safePointIcon = L.divIcon({
  html: `<div style="background:#137A3F;color:#fff;border:2px solid #fff;border-radius:9999px;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:700;box-shadow:0 3px 10px rgba(0,0,0,0.28)">✓</div>`,
  className: '', iconSize: [28, 28], iconAnchor: [14, 14],
});

const hospitalIcon = L.divIcon({
  html: `<div style="background:#000000;color:#fff;border:2px solid #fff;border-radius:9999px;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:15px;font-weight:700;box-shadow:0 3px 10px rgba(0,0,0,0.28)">+</div>`,
  className: '', iconSize: [28, 28], iconAnchor: [14, 14],
});

const myLocationIcon = L.divIcon({
  html: `<div style="background:#0447ff;border:3px solid #fff;border-radius:9999px;width:18px;height:18px;box-shadow:0 0 0 6px rgba(4,71,255,0.22)"></div>`,
  className: '', iconSize: [18, 18], iconAnchor: [9, 9],
});

const familySosIcon = L.divIcon({
  html: `<div style="background:#b3141b;color:#fff;border:3px solid #fff;border-radius:9999px;width:28px;height:28px;display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;box-shadow:0 0 0 8px rgba(179,20,27,0.28)">SOS</div>`,
  className: '', iconSize: [28, 28], iconAnchor: [14, 14],
});

function RecenterMap({ center, routeCoords }) {
  const map = useMap();
  useEffect(() => {
    if (routeCoords?.length >= 2) {
      map.fitBounds(routeCoords, { padding: [46, 46], maxZoom: 16, animate: true });
      return;
    }
    if (center) map.setView(center, map.getZoom(), { animate: true });
  }, [center?.[0], center?.[1], routeCoords]);
  return null;
}

async function fetchDirectBrowserOsrm(fromLat, fromLon, toLat, toLon) {
  const urls = [
    {
      url: `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`,
      useDur: true,
    },
    {
      url: `https://router.project-osrm.org/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`,
      useDur: false,
    },
  ];
  for (const { url, useDur } of urls) {
    try {
      const resp = await fetch(url, { signal: AbortSignal.timeout(6500) });
      if (!resp.ok) continue;
      const data = await resp.json();
      const route = data?.routes?.[0];
      if (route?.geometry?.coordinates?.length >= 2) {
        const distM = Math.round(route.distance);
        return {
          source: 'osrm',
          distanceM: distM,
          durationMin: useDur && Number.isFinite(route.duration)
            ? Math.max(1, Math.round(route.duration / 60))
            : Math.max(1, Math.round(distM / 80)),
          coordinates: route.geometry.coordinates.map(([lo, la]) => [la, lo]),
        };
      }
    } catch {}
  }
  return null;
}

export default function MapScreen() {
  const { t, i18n } = useTranslation();
  const { state, dispatch, toast } = useAppState();
  const [searchParams, setSearchParams] = useSearchParams();
  const focusLat = parseFloat(searchParams.get('focusLat'));
  const focusLon = parseFloat(searchParams.get('focusLon'));
  const focusName = searchParams.get('focusName');
  const hasFocus = Number.isFinite(focusLat) && Number.isFinite(focusLon);

  const [myPos, setMyPos] = useState(hasFocus ? [focusLat, focusLon] : null);
  const [filter, setFilter] = useState('all'); // all | shelter | hospital | school
  const [showZones, setShowZones] = useState(true);
  const [selectedPoint, setSelectedPoint] = useState(null);
  const [routeData, setRouteData] = useState(null); // { source, distanceM, durationMin, coordinates }
  const [routing, setRouting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [placeQuery, setPlaceQuery] = useState('');
  const [placeResults, setPlaceResults] = useState([]);
  const [searchingPlace, setSearchingPlace] = useState(false);
  const [previewGeo, setPreviewGeo] = useState(null);

  const origin = useMemo(() => {
    if (hasFocus) return [focusLat, focusLon];
    if (myPos) return myPos;
    const lat = state.location?.lat ?? state.device?.cellLat ?? 27.7172;
    const lon = state.location?.lon ?? state.device?.cellLon ?? 85.3240;
    return [lat, lon];
  }, [hasFocus, focusLat, focusLon, myPos, state.location?.lat, state.location?.lon, state.device?.cellLat, state.device?.cellLon]);

  useEffect(() => {
    if (hasFocus) {
      setMyPos([focusLat, focusLon]);
      api.getGeoContext(focusLat, focusLon).then(g => setPreviewGeo(g)).catch(() => {});
      return;
    }
    setPreviewGeo(null);
    navigator.geolocation?.getCurrentPosition(
      pos => {
        const coords = [pos.coords.latitude, pos.coords.longitude];
        setMyPos(coords);
        api.getGeoContext(coords[0], coords[1]).then(g => dispatch({ type: 'SET_GEO_CONTEXT', payload: g })).catch(() => {});
      },
      () => {}
    );
  }, [hasFocus, focusLat, focusLon]);

  // Ensure geoContext loads if user came directly to /map before GPS fired
  useEffect(() => {
    if (!state.geoContext) {
      api.getGeoContext(origin[0], origin[1])
        .then(g => dispatch({ type: 'SET_GEO_CONTEXT', payload: g }))
        .catch(() => {});
    }
  }, [origin[0], origin[1]]);

  const activeGeo = previewGeo ?? state.geoContext;

  const safePoints = useMemo(() => {
    const dyn = activeGeo?.safePoints ?? [];
    if (dyn.length > 0) return dyn;
    return (state.bootstrap?.safePoints ?? [])
      .map(sp => ({ ...sp, dist: haversineMetres(origin[0], origin[1], sp.lat, sp.lon) }))
      .filter(sp => sp.dist <= 35000);
  }, [activeGeo?.safePoints, state.bootstrap?.safePoints, origin]);

  const zones = state.bootstrap?.zones ?? [];
  const routes = state.bootstrap?.routes ?? [];
  const activeAlerts = previewGeo ? [] : (state.activeAlerts ?? []);
  const areaLabel = activeGeo?.area ? localizedName(activeGeo.area, i18n.language) : '';

  const filteredPoints = useMemo(() => {
    return safePoints
      .filter(sp => {
        if (filter === 'all') return true;
        if (filter === 'hospital') return sp.kind === 'hospital';
        if (filter === 'shelter') return ['evacuation', 'shelter', 'open_field', 'high_ground'].includes(sp.kind);
        if (filter === 'school') return ['school', 'college'].includes(sp.kind);
        return true;
      })
      .map(sp => ({
        ...sp,
        dist: haversineMetres(origin[0], origin[1], sp.lat, sp.lon),
        dir: compassDirection(origin[0], origin[1], sp.lat, sp.lon),
      }))
      .sort((a, b) => a.dist - b.dist);
  }, [safePoints, filter, origin]);

  const selectPointAndRoute = async (sp) => {
    setSelectedPoint(sp);
    setRouting(true);
    try {
      // Only use a static pre-mapped route if it has rich geometry and starts close to current origin
      const verified = routes.find(r => r.safe_point_id === sp.id);
      if (verified && haversineMetres(origin[0], origin[1], sp.lat, sp.lon) <= 10000) {
        const pts = parseRouteLine(verified.line);
        if (pts.length >= 3 && haversineMetres(origin[0], origin[1], pts[0][0], pts[0][1]) <= 600) {
          setRouteData({
            source: 'verified',
            distanceM: Math.round(sp.dist),
            durationMin: Math.max(1, Math.round(sp.dist / 75)),
            coordinates: pts,
            verifiedAt: verified.verified_at,
          });
          setRouting(false);
          return;
        }
      }
      let res = await api.getGeoRoute(origin[0], origin[1], sp.lat, sp.lon).catch(() => null);
      if (!res || res.source === 'fallback' || (res.coordinates?.length ?? 0) <= 2) {
        const browserOsrm = await fetchDirectBrowserOsrm(origin[0], origin[1], sp.lat, sp.lon);
        if (browserOsrm) res = browserOsrm;
      }
      if (res) {
        setRouteData(res);
      } else {
        throw new Error('route_unavailable');
      }
    } catch {
      const browserOsrm = await fetchDirectBrowserOsrm(origin[0], origin[1], sp.lat, sp.lon);
      if (browserOsrm) {
        setRouteData(browserOsrm);
      } else {
        const distM = Math.round(haversineMetres(origin[0], origin[1], sp.lat, sp.lon));
        setRouteData({
          source: 'fallback',
          distanceM: distM,
          durationMin: Math.max(1, Math.round(distM / 80)),
          coordinates: [origin, [sp.lat, sp.lon]],
        });
      }
    }
    setRouting(false);
  };

  // Auto-route to nearest safe place if ?alert= or specific ?pointId= is passed
  useEffect(() => {
    const alertId = searchParams.get('alert');
    const pointId = searchParams.get('pointId');
    if (pointId && filteredPoints.length > 0 && !selectedPoint) {
      const target = filteredPoints.find(p => p.id === pointId) || filteredPoints[0];
      selectPointAndRoute(target);
      return;
    }
    if (alertId && filteredPoints.length > 0 && !selectedPoint) {
      selectPointAndRoute(filteredPoints[0]);
    }
  }, [searchParams, filteredPoints.length]);

  const evacPlan = activeGeo?.evacuationPlan ?? null;

  const refreshNearby = async () => {
    setRefreshing(true);
    try {
      const geo = await api.getGeoContext(origin[0], origin[1]);
      if (previewGeo || hasFocus) setPreviewGeo(geo);
      else dispatch({ type: 'SET_GEO_CONTEXT', payload: geo });
      toast(`Updated ${geo.safePoints?.length ?? 0} nearby safe places`);
    } catch {}
    setRefreshing(false);
  };

  const handlePlaceSearch = async (e) => {
    e?.preventDefault?.();
    if (!placeQuery.trim() || placeQuery.trim().length < 2) return;
    setSearchingPlace(true);
    try {
      const res = await api.searchGeo(placeQuery.trim());
      setPlaceResults(res.results ?? []);
      if ((res.results ?? []).length === 0) toast('No matching location found in Nepal');
    } catch {
      toast('Search unavailable offline');
    }
    setSearchingPlace(false);
  };

  const selectNepalPlace = async (r) => {
    setPlaceResults([]);
    setPlaceQuery(r.shortName || '');
    setSelectedPoint(null);
    setRouteData(null);
    if (searchParams.toString()) setSearchParams({});
    setMyPos([r.lat, r.lon]);
    setRefreshing(true);
    try {
      const geo = await api.getGeoContext(r.lat, r.lon);
      setPreviewGeo(geo);
      toast(`Showing ${geo.safePoints?.length ?? 0} real shelters around ${r.shortName}`);
    } catch {}
    setRefreshing(false);
  };

  const mapCenter = selectedPoint ? [selectedPoint.lat, selectedPoint.lon] : origin;

  return (
    <div className="screen" style={{ gap: 16 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <h1>{t('map.title')}</h1>
          <p className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)' }}>
            {areaLabel ? `${areaLabel} · ` : ''}{safePoints.length} nearby {t('map.safe_points').toLowerCase()}
          </p>
        </div>

        <form onSubmit={handlePlaceSearch} style={{ display: 'flex', gap: 6, flex: '1 1 220px', width: '100%', minWidth: 0, maxWidth: 420 }}>
          <input
            className="input"
            style={{ padding: '7px 12px', minHeight: 42, flex: 1, minWidth: 0 }}
            placeholder="Search Nepal town / VDC (e.g. Pokhara, Jumla)…"
            value={placeQuery}
            onChange={e => setPlaceQuery(e.target.value)}
          />
          <button type="submit" className="btn btn-secondary btn-sm" style={{ minHeight: 42 }} disabled={searchingPlace}>
            <MagnifyingGlass size={15} />
            <span>{searchingPlace ? '…' : 'Search'}</span>
          </button>
        </form>

        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          {[
            { key: 'all', label: t('map.filter.all') },
            { key: 'shelter', label: 'Shelters / Parks' },
            { key: 'hospital', label: t('map.filter.hospital') },
            { key: 'school', label: 'Schools' },
          ].map(f => (
            <button
              key={f.key}
              className={`btn btn-sm ${filter === f.key ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
          <button
            className="btn btn-secondary btn-sm"
            onClick={() => {
              setSelectedPoint(null);
              setRouteData(null);
              setPlaceResults([]);
              setPreviewGeo(null);
              if (searchParams.toString()) setSearchParams({});
              navigator.geolocation?.getCurrentPosition(p => {
                const coords = [p.coords.latitude, p.coords.longitude];
                setMyPos(coords);
                dispatch({ type: 'SET_LOCATION', payload: { lat: coords[0], lon: coords[1] } });
                api.getGeoContext(coords[0], coords[1]).then(g => dispatch({ type: 'SET_GEO_CONTEXT', payload: g })).catch(() => {});
              }, () => {});
            }}
          >
            <Crosshair size={15} />
            {t('map.recenter')}
          </button>
          <button className="btn btn-secondary btn-sm" onClick={refreshNearby} disabled={refreshing}>
            <ArrowsClockwise size={15} />
            <span>Refresh Places</span>
          </button>
        </div>
      </div>

      {placeResults.length > 0 && (
        <div className="card-elevated" style={{ padding: 12, display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <span className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)' }}>NEPAL LOCATIONS:</span>
          {placeResults.map((r, i) => (
            <button
              key={`${r.lat}-${r.lon}-${i}`}
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => selectNepalPlace(r)}
            >
              <MapPin size={14} />
              <span>{r.shortName}</span>
            </button>
          ))}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setPlaceResults([])}>Close</button>
        </div>
      )}

      {hasFocus && (
        <div className="card-elevated tier-emergency" style={{ padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
          <div>
            <strong>Tracking Family SOS: {focusName || 'Family member'}</strong>
            <div className="mono" style={{ fontSize: 12 }}>
              Pin {focusLat.toFixed(4)}° N, {focusLon.toFixed(4)}° E · {areaLabel || 'Resolving area…'}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <a className="btn btn-secondary btn-sm" href={`https://maps.google.com/?q=${focusLat},${focusLon}`} target="_blank" rel="noopener noreferrer">
              Google Maps Directions
            </a>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => { setSearchParams({}); setSelectedPoint(null); setRouteData(null); }}
            >
              Return to My GPS
            </button>
          </div>
        </div>
      )}

      {evacPlan && (
        <div
          className={`card-elevated ${evacPlan.safetyStatus === 'evacuate' ? 'tier-emergency' : evacPlan.safetyStatus === 'caution' ? 'tier-warning' : ''}`}
          style={{ padding: '12px 16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}
        >
          <div style={{ minWidth: 0, flex: '1 1 320px' }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--color-smoke)' }}>
              AI AUTO-SUGGESTED EVACUATION ({evacPlan.source?.toUpperCase()}) · {evacPlan.recommendedPointName}
            </div>
            <div style={{ fontSize: '0.88rem', color: 'var(--color-ink)', marginTop: 2 }}>
              {evacPlan.aiSafetyCheck} {evacPlan.whyThisShelter}
            </div>
          </div>
          {evacPlan.recommendedPointId && (
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => {
                const sp = filteredPoints.find(p => p.id === evacPlan.recommendedPointId) || safePoints.find(p => p.id === evacPlan.recommendedPointId);
                if (sp) selectPointAndRoute(sp);
              }}
            >
              <NavigationArrow size={14} weight="fill" />
              Route to AI Shelter
            </button>
          )}
        </div>
      )}

      <div className="bento-grid bento-grid-2" style={{ alignItems: 'stretch' }}>
        <div className="card-elevated map-viewport">
          <MapContainer center={mapCenter} zoom={14} style={{ width: '100%', height: '100%' }} zoomControl={false}>
            <TileLayer
              attribution='&copy; OpenStreetMap contributors'
              url="/api/tiles/{z}/{x}/{y}.png"
            />
            <ZoomControl position="topright" />
            <RecenterMap center={mapCenter} routeCoords={routeData?.coordinates} />

            <Marker position={origin} icon={hasFocus ? familySosIcon : myLocationIcon}>
              <Popup>
                <strong>{hasFocus ? `SOS: ${focusName || 'Family member'}` : t('map.my_location')}</strong><br />
                <span className="mono">{origin[0].toFixed(4)}, {origin[1].toFixed(4)}</span>
              </Popup>
            </Marker>

            {showZones && zones.map(zone => (
              <Circle
                key={zone.id}
                center={[zone.center_lat, zone.center_lon]}
                radius={zone.radius_m}
                pathOptions={{ color: '#44403b', fillColor: '#a59f97', fillOpacity: 0.06, weight: 1.5, dashArray: '6 6' }}
              />
            ))}

            {activeAlerts.map(a => (
              <Circle
                key={a.id}
                center={[a.center_lat, a.center_lon]}
                radius={a.radius_m}
                pathOptions={{
                  color: a.tier === 'emergency' ? '#b3141b' : '#c2410c',
                  fillColor: a.tier === 'emergency' ? '#b3141b' : '#c2410c',
                  fillOpacity: 0.16,
                  weight: 2,
                }}
              />
            ))}

            {filteredPoints.map(sp => (
              <Marker
                key={sp.id}
                position={[sp.lat, sp.lon]}
                icon={sp.kind === 'hospital' ? hospitalIcon : safePointIcon}
                eventHandlers={{ click: () => selectPointAndRoute(sp) }}
              >
                <Popup>
                  <strong>{localizedName(sp, i18n.language)}</strong><br />
                  <span className="mono">{formatDistance(sp.dist)} · {sp.dir} · {sp.kind}</span>
                  <button
                    className="btn btn-primary btn-sm"
                    style={{ marginTop: 8, width: '100%' }}
                    onClick={() => selectPointAndRoute(sp)}
                  >
                    {t('map.route.show')}
                  </button>
                </Popup>
              </Marker>
            ))}

            {routeData?.coordinates?.length >= 2 && (
              <>
                <Polyline
                  positions={routeData.coordinates}
                  pathOptions={{
                    color: '#ffffff',
                    weight: 8,
                    opacity: 0.92,
                  }}
                />
                <Polyline
                  positions={routeData.coordinates}
                  pathOptions={{
                    color: '#0447ff',
                    weight: 5,
                    opacity: 0.95,
                    dashArray: routeData.source === 'fallback' ? '8 8' : undefined,
                  }}
                />
              </>
            )}
          </MapContainer>

          {(routeData || routing) && (
            <div
              className="card-elevated"
              style={{
                position: 'absolute', bottom: 24, left: 10, right: 10, zIndex: 1050,
                padding: '12px 14px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10,
              }}
            >
              <div style={{ minWidth: 0, flex: '1 1 180px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                  <NavigationArrow size={17} weight="fill" color="#0447ff" />
                  <span>{selectedPoint ? localizedName(selectedPoint, i18n.language) : t('map.route')}</span>
                </div>
                {routing ? (
                  <p className="mono" style={{ fontSize: 12 }}>Calculating street route…</p>
                ) : (
                  <p style={{ fontSize: '0.85rem', marginTop: 2 }}>
                    <span className="mono" style={{ fontWeight: 600, color: 'var(--color-ink)' }}>
                      {formatDistance(routeData.distanceM)} · ~{routeData.durationMin} min walk
                    </span>
                    {' · '}
                    {routeData.source === 'osrm'
                      ? 'Street walking route'
                      : routeData.source === 'verified'
                        ? 'Verified evacuation route'
                        : t('map.route.fallback')}
                  </p>
                )}
              </div>
              <button className="btn btn-secondary btn-sm" onClick={() => { setRouteData(null); setSelectedPoint(null); }}>
                {t('common.close')}
              </button>
            </div>
          )}
        </div>

        {/* Dynamic Safe Places List */}
        <div className="card map-sidebar">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <h3>{t('map.safe_points')}</h3>
            <span className="pill">{filteredPoints.length}</span>
          </div>

          {filteredPoints.length === 0 && (
            <div className="card-elevated">
              <p style={{ fontSize: '0.875rem' }}>
                No mapped buildings match this filter nearby. Tap <strong>All</strong>, click <strong>Refresh Places</strong>, or follow high open ground & main roads away from rivers/slopes.
              </p>
            </div>
          )}

          {filteredPoints.map(sp => {
            const isSelected = selectedPoint?.id === sp.id;
            return (
              <div
                key={sp.id}
                className="card-elevated"
                style={{
                  padding: '14px 16px',
                  borderColor: isSelected ? 'var(--color-ink)' : 'var(--color-stone)',
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <ShieldCheck size={16} weight="fill" color="var(--safe)" />
                    <strong style={{ fontWeight: 500 }}>{localizedName(sp, i18n.language)}</strong>
                  </div>
                  <div className="mono" style={{ fontSize: 12, color: 'var(--color-smoke)', marginTop: 4 }}>
                    {formatDistance(sp.dist)} · {sp.dir} · {sp.kind}
                    {sp.source === 'verified' ? ' · Verified' : ''}
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => selectPointAndRoute(sp)}
                >
                  {t('map.route.show')}
                </button>
              </div>
            );
          })}

          <div className="card-elevated" style={{ padding: 14, marginTop: 'auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
              <MapPin size={16} />
              <strong style={{ fontSize: '0.875rem' }}>{t('map.offline')}</strong>
            </div>
            <p style={{ fontSize: '0.8125rem' }}>{t('map.route.fallback')}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
