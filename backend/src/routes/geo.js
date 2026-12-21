// routes/geo.js — Universal Nepal GPS detection, real nearby Evacuation Safe Places (Overpass + Nominatim adaptive search),
// town lookup (/api/geo/search), local weather/seismic/fire/flood/GDACS telemetry, and real OSRM street walking evacuation routes.
// DATA SOURCES: Open-Meteo weather+elevation+flood, USGS FDSN earthquakes, NASA FIRMS fire hotspots, GDACS disaster RSS.
import { getDb, getConfig } from '../db.js';
import { requireDevice, err } from '../auth.js';
import { computeCorroboration, haversineMetres, isInAudience } from '../core/scoring.js';
import { suggestEvacuationWithAI } from '../core/groq.js';
import { classifyTerrain } from '../core/hazards.js';

const GEO_CACHE = new Map();
const CACHE_TTL_MS = 60 * 60 * 1000;

function cacheGet(key, ttl = CACHE_TTL_MS) {
  const entry = GEO_CACHE.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > ttl) {
    GEO_CACHE.delete(key);
    return null;
  }
  return entry.data;
}

function cacheSet(key, data) {
  if (GEO_CACHE.size > 500) {
    const oldest = GEO_CACHE.keys().next().value;
    GEO_CACHE.delete(oldest);
  }
  GEO_CACHE.set(key, { data, at: Date.now() });
}

function parseJsonSafe(v, fb) {
  if (v == null) return fb;
  if (typeof v !== 'string') return v;
  try { return JSON.parse(v); } catch { return fb; }
}

export async function fetchNominatimArea(lat, lon) {
  const key = `nom14b:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = cacheGet(key, 12 * CACHE_TTL_MS);
  if (cached) return cached;

  try {
    // 1. Primary: Nominatim zoom=14 (single request per coordinate to respect 1 req/s policy)
    const nomRes = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=14&accept-language=en`,
      { headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)' }, signal: AbortSignal.timeout(5000) }
    ).then(r => (r.ok ? r.json() : null)).catch(() => null);

    let localName = '';
    let province = '';
    if (nomRes?.address) {
      const a = nomRes.address;
      localName = a.city || a.town || a.municipality || a.village || a.suburb || a.county || a.state_district || nomRes.display_name?.split(',')[0] || '';
      province = a.state || a.region || '';
    }

    // 2. Fallback if Nominatim throttled: Photon reverse geocode
    if (!localName) {
      const phRes = await fetch(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lon}`, {
        signal: AbortSignal.timeout(5000),
      }).then(r => (r.ok ? r.json() : null)).catch(() => null);
      const p = phRes?.features?.[0]?.properties ?? {};
      localName = p.city || p.town || p.village || p.district || p.county || p.name || '';
      province = p.state || '';
    }

    const cleanLocal = localName || 'Nepal';
    const full = province && province !== cleanLocal ? `${cleanLocal} · ${province}` : cleanLocal;
    const area = {
      name: full,
      name_i18n: { en: full, ne: full },
      city: cleanLocal,
      province,
    };
    if (cleanLocal !== 'Nepal') cacheSet(key, area);
    return area;
  } catch {
    return { name: 'Nepal', name_i18n: { en: 'Nepal', ne: 'नेपाल' }, city: 'Nepal', province: '' };
  }
}

export async function fetchTerrainProfile(lat, lon) {
  const key = `terrain:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = cacheGet(key, 24 * CACHE_TTL_MS);
  if (cached) return cached;

  const d = 0.0045; // ~500m 5-point DEM stencil (center, N, S, E, W)
  const lats = [lat, lat + d, lat - d, lat, lat].map(v => v.toFixed(5)).join(',');
  const lons = [lon, lon, lon, lon + d, lon - d].map(v => v.toFixed(5)).join(',');
  try {
    const resp = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lons}`, {
      signal: AbortSignal.timeout(5000),
    });
    if (resp.ok) {
      const data = await resp.json();
      const pts = (data?.elevation ?? []).filter(Number.isFinite);
      if (pts.length >= 2) {
        const centerElev = pts[0];
        const reliefM = Math.max(...pts) - Math.min(...pts);
        const slopeDeg = Math.round((Math.atan2(reliefM, 1000) * 180) / Math.PI);
        const profile = { elevationM: Math.round(centerElev), reliefM: Math.round(reliefM), slopeDeg };
        cacheSet(key, profile);
        return profile;
      }
    }
  } catch {}
  return { elevationM: 0, reliefM: 0, slopeDeg: 0 };
}

// ── NASA EONET open wildfire events (free no-key official NASA API) & Nepal Govt NDRRMA BIPAD Portal ──────────────────────
// Open-Meteo Flood API + Nepal DHM hydrology river gauges + UN/EU GDACS disaster RSS.

async function fetchFireHotspots(lat, lon) {
  const key = 'eonet:wildfires';
  const cached = cacheGet(key, 45 * 60 * 1000);
  let events = cached;
  if (!events) {
    try {
      const resp = await fetch('https://eonet.gsfc.nasa.gov/api/v3/events?status=open&category=wildfires&limit=60', {
        headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)' },
        signal: AbortSignal.timeout(6000),
      });
      if (resp.ok) {
        const data = await resp.json();
        events = (data?.events ?? []).flatMap(ev => {
          const g = ev.geometry?.[ev.geometry.length - 1];
          const [eLon, eLat] = g?.coordinates ?? [];
          if (!Number.isFinite(eLat) || !Number.isFinite(eLon)) return [];
          return [{ title: ev.title, lat: eLat, lon: eLon }];
        });
      } else {
        events = [];
      }
      cacheSet(key, events);
    } catch {
      events = [];
      cacheSet(key, []);
    }
  }
  return events.filter(e => haversineMetres(lat, lon, e.lat, e.lon) <= 60000).length;
}

async function fetchNepalGovSnapshot() {
  const key = 'bipad:gov:snapshot';
  const cached = cacheGet(key, 20 * 60 * 1000);
  if (cached) return cached;

  const snapshot = { rivers: [], alerts: [], incidents: [], ok: false };
  try {
    const hdrs = { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)' };
    const [rRes, aRes, iRes] = await Promise.allSettled([
      fetch('https://bipadportal.gov.np/api/v1/river/?ordering=-id&limit=60', { headers: hdrs, signal: AbortSignal.timeout(5000) }),
      fetch('https://bipadportal.gov.np/api/v1/alert/?ordering=-created_on&limit=15', { headers: hdrs, signal: AbortSignal.timeout(5000) }),
      fetch('https://bipadportal.gov.np/api/v1/incident/?ordering=-incident_on&limit=30', { headers: hdrs, signal: AbortSignal.timeout(5000) }),
    ]);

    if (rRes.status === 'fulfilled' && rRes.value.ok) {
      const rJson = await rRes.value.json();
      snapshot.rivers = (rJson?.results ?? []).filter(r =>
        r.waterLevel != null && Array.isArray(r.point?.coordinates) && r.point.coordinates.length >= 2
      );
      snapshot.ok = true;
    }
    if (aRes.status === 'fulfilled' && aRes.value.ok) {
      const aJson = await aRes.value.json();
      const nowMs = Date.now();
      snapshot.alerts = (aJson?.results ?? []).filter(a => {
        if (!a.public || !Array.isArray(a.point?.coordinates)) return false;
        if (a.expireOn && new Date(a.expireOn).getTime() <= nowMs) return false;
        return true;
      });
      snapshot.ok = true;
    }
    if (iRes.status === 'fulfilled' && iRes.value.ok) {
      const iJson = await iRes.value.json();
      const cutoffMs = Date.now() - 48 * 3600 * 1000;
      snapshot.incidents = (iJson?.results ?? []).filter(inc => {
        if (!Array.isArray(inc.point?.coordinates)) return false;
        const ts = new Date(inc.incidentOn || inc.createdOn || 0).getTime();
        return ts >= cutoffMs;
      });
      snapshot.ok = true;
    }
  } catch {}

  cacheSet(key, snapshot);
  return snapshot;
}

async function fetchNepalGovTelemetry(lat, lon) {
  const snap = await fetchNepalGovSnapshot();
  if (!snap?.ok) return { dhmRiver: null, govAlerts: [], govIncidents: [], govSourceActive: false };

  let dhmRiver = null;
  let bestDist = Infinity;
  for (const r of snap.rivers) {
    const [rLon, rLat] = r.point.coordinates;
    const d = haversineMetres(lat, lon, rLat, rLon);
    if (d <= 65000 && d < bestDist) {
      bestDist = d;
      const status = String(r.status || '').toUpperCase();
      const aboveWarning = status.includes('ABOVE') ||
        (r.warningLevel != null && Number(r.waterLevel) >= Number(r.warningLevel));
      dhmRiver = {
        station: r.title,
        basin: r.basin || '',
        waterLevelM: Number(Number(r.waterLevel).toFixed(2)),
        warningLevelM: r.warningLevel ?? null,
        dangerLevelM: r.dangerLevel ?? null,
        status: r.status || 'BELOW WARNING LEVEL',
        aboveWarning,
        measuredAt: r.waterLevelOn || r.createdOn,
        distKm: Number((d / 1000).toFixed(1)),
      };
    }
  }

  const govAlerts = snap.alerts
    .map(a => {
      const [aLon, aLat] = a.point.coordinates;
      const dist = haversineMetres(lat, lon, aLat, aLon);
      return {
        id: a.id,
        title: a.title,
        titleNe: a.titleNe,
        source: a.source || 'bipad',
        verified: Boolean(a.verified),
        createdOn: a.createdOn,
        distKm: Number((dist / 1000).toFixed(1)),
        dist,
      };
    })
    .filter(a => a.dist <= 65000)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 3);

  const govIncidents = snap.incidents
    .map(inc => {
      const [iLon, iLat] = inc.point.coordinates;
      const dist = haversineMetres(lat, lon, iLat, iLon);
      return {
        id: inc.id,
        title: inc.title,
        titleNe: inc.titleNe,
        incidentOn: inc.incidentOn || inc.createdOn,
        distKm: Number((dist / 1000).toFixed(1)),
        dist,
      };
    })
    .filter(inc => inc.dist <= 50000)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 5);

  return { dhmRiver, govAlerts, govIncidents, govSourceActive: true };
}

async function fetchRiverDischarge(lat, lon) {
  const key = `flood:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = cacheGet(key, 3 * 60 * 60 * 1000); // 3h cache
  if (cached !== null) return cached;
  try {
    const url = `https://flood-api.open-meteo.com/v1/flood?latitude=${lat}&longitude=${lon}&daily=river_discharge_max&forecast_days=3&timezone=Asia/Kathmandu`;
    const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!resp.ok) { cacheSet(key, null); return null; }
    const data = await resp.json();
    const vals = (data?.daily?.river_discharge_max ?? []).filter(Number.isFinite);
    if (!vals.length) { cacheSet(key, null); return null; }
    const maxDischarge = Math.max(...vals);
    cacheSet(key, maxDischarge);
    return maxDischarge;
  } catch { cacheSet(key, null); return null; }
}

async function fetchGdacsAlert(lat, lon) {
  const key = 'gdacs:rss';
  const cached = cacheGet(key, 30 * 60 * 1000); // 30 min cache (shared — only 1 RSS fetch for all users)
  let entries;
  if (cached !== null) {
    entries = cached;
  } else {
    try {
      const resp = await fetch('https://www.gdacs.org/xml/rss.xml', {
        headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0' },
        signal: AbortSignal.timeout(7000),
      });
      const text = resp.ok ? await resp.text() : '';
      // Parse <item> blocks — extract <title>, <gdacs:alertlevel>, <gdacs:country>
      entries = [];
      const itemRx = /<item>([\s\S]*?)<\/item>/gi;
      let m;
      while ((m = itemRx.exec(text)) !== null) {
        const block = m[1];
        const title = (/<title>([\s\S]*?)<\/title>/i.exec(block)?.[1] ?? '').replace(/<!\[CDATA\[|\]\]>/g, '').trim();
        const level = (/<gdacs:alertlevel>([\s\S]*?)<\/gdacs:alertlevel>/i.exec(block)?.[1] ?? '').trim().toLowerCase();
        const country = (/<gdacs:country>([\s\S]*?)<\/gdacs:country>/i.exec(block)?.[1] ?? '').replace(/<!\[CDATA\[|\]\]>/g, '').trim().toLowerCase();
        const point = /<georss:point>([\s\S]*?)<\/georss:point>/i.exec(block)?.[1]?.trim() ?? '';
        const [gLat, gLon] = point.split(' ').map(Number);
        entries.push({ title, level, country, gLat: gLat || 0, gLon: gLon || 0 });
      }
      cacheSet(key, entries);
    } catch { entries = []; cacheSet(key, []); }
  }

  // Find closest Nepal-affecting GDACS event within 1500 km (whole South Asia context)
  const nearby = entries
    .filter(e => e.country.includes('nepal') || (Number.isFinite(e.gLat) && Math.abs(e.gLat - lat) < 14 && Math.abs(e.gLon - lon) < 14))
    .sort((a, b) => {
      const distA = Math.abs(a.gLat - lat) + Math.abs(a.gLon - lon);
      const distB = Math.abs(b.gLat - lat) + Math.abs(b.gLon - lon);
      return distA - distB;
    });

  if (!nearby.length) return null;
  const top = nearby[0];
  return { level: top.level || 'green', title: top.title.slice(0, 120) };
}

export async function fetchLocalTelemetry(lat, lon, cfg) {
  const key = `tel4:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = cacheGet(key, 20 * 60 * 1000);
  if (cached) return cached;

  let rain3h = 0;
  let rain24h = 0;
  let forecastRain6h = 0;
  let windMaxKmh = 0;
  let maxWeatherCode = 0;
  let tempC = null;
  let soilMoisture = null;
  let maxMag = 0;
  let rawTerrain = { elevationM: 0, reliefM: 0, slopeDeg: 0 };
  let activeFires = 0;
  let riverDischargeMax = null;
  let gdacsAlert = null;
  let nepalGov = { dhmRiver: null, govAlerts: [], govIncidents: [], govSourceActive: false };

  await Promise.allSettled([
    (async () => {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=precipitation,wind_speed_10m,weather_code,temperature_2m,soil_moisture_0_to_7cm&past_days=1&forecast_days=1&timezone=Asia/Kathmandu`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!resp.ok) return;
      const data = await resp.json();
      const times = data?.hourly?.time ?? [];
      const precip = data?.hourly?.precipitation ?? [];
      const wind = data?.hourly?.wind_speed_10m ?? [];
      const codes = data?.hourly?.weather_code ?? [];
      const temps = data?.hourly?.temperature_2m ?? [];
      const moist = data?.hourly?.soil_moisture_0_to_7cm ?? [];
      const nowMs = Date.now();
      for (let i = 0; i < times.length; i++) {
        const tMs = new Date(times[i]).getTime();
        if (tMs <= nowMs) {
          if (tMs >= nowMs - 3 * 3600 * 1000) rain3h += precip[i] ?? 0;
          if (tMs >= nowMs - 24 * 3600 * 1000) rain24h += precip[i] ?? 0;
          if (tMs >= nowMs - 3 * 3600 * 1000) {
            windMaxKmh = Math.max(windMaxKmh, wind[i] ?? 0);
            maxWeatherCode = Math.max(maxWeatherCode, codes[i] ?? 0);
            if (temps[i] != null) tempC = temps[i];
            if (moist[i] != null) soilMoisture = moist[i];
          }
        } else if (tMs <= nowMs + 6 * 3600 * 1000) {
          forecastRain6h += precip[i] ?? 0;
          windMaxKmh = Math.max(windMaxKmh, wind[i] ?? 0);
          maxWeatherCode = Math.max(maxWeatherCode, codes[i] ?? 0);
        }
      }
    })(),
    (async () => {
      rawTerrain = await fetchTerrainProfile(lat, lon);
    })(),
    (async () => {
      const startTime = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
      const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(startTime)}&latitude=${lat}&longitude=${lon}&maxradiuskm=250&orderby=magnitude&limit=5`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!resp.ok) return;
      const data = await resp.json();
      maxMag = data?.features?.[0]?.properties?.mag ?? 0;
    })(),
    (async () => { activeFires = await fetchFireHotspots(lat, lon); })(),
    (async () => { riverDischargeMax = await fetchRiverDischarge(lat, lon); })(),
    (async () => { gdacsAlert = await fetchGdacsAlert(lat, lon); })(),
    (async () => { nepalGov = await fetchNepalGovTelemetry(lat, lon); })(),
  ]);

  const terrain = classifyTerrain({ ...rawTerrain, soilMoisture });
  const cor = computeCorroboration({ rain3hMm: rain3h, rain24hMm: rain24h, maxQuakeMag: maxMag, newsItems: nepalGov.govAlerts.length + nepalGov.govIncidents.length, cfg });
  const stormRisk = maxWeatherCode >= 95 || windMaxKmh >= 65 || forecastRain6h >= 40;
  const terrainRainTrigger =
    (terrain.landslideSusceptibility === 'high' && (rain3h >= 25 || forecastRain6h >= 35 || (rain24h >= 75 && (soilMoisture ?? 0) >= 0.35))) ||
    (terrain.floodSusceptibility === 'high' && (rain3h >= 35 || forecastRain6h >= 40));

  // Fire boost: NASA EONET open wildfire events within 60 km
  const fireBoost = activeFires >= 3 ? 0.6 : activeFires >= 1 ? 0.45 : 0;
  // River flood boost: Open-Meteo GloFAS >300 m³/s OR official Nepal DHM river gauge >= warning level
  const dhmFloodRisk = Boolean(nepalGov.dhmRiver?.aboveWarning);
  const riverFloodRisk = dhmFloodRisk || (riverDischargeMax != null && riverDischargeMax >= 300);
  const riverBoost = dhmFloodRisk ? 0.65 : riverFloodRisk ? 0.55 : 0;
  // Official Nepal Govt NDRRMA BIPAD active warning or UN/EU GDACS alert
  const govAlertBoost = nepalGov.govAlerts.length > 0 ? 0.7 : 0;
  const gdacsBoost = gdacsAlert?.level === 'red' ? 0.7 : gdacsAlert?.level === 'orange' ? 0.5 : 0;

  const boostedD = Math.max(
    cor.D,
    forecastRain6h >= 45 || windMaxKmh >= 70 || terrainRainTrigger ? 0.55 : 0,
    fireBoost,
    riverBoost,
    govAlertBoost,
    gdacsBoost,
  );

  const result = {
    ...cor,
    D: boostedD,
    rain3h: Number(rain3h.toFixed(1)),
    rain24h: Number(rain24h.toFixed(1)),
    forecastRain6h: Number(forecastRain6h.toFixed(1)),
    windMaxKmh: Math.round(windMaxKmh),
    stormRisk,
    tempC: tempC != null ? Number(tempC.toFixed(1)) : null,
    soilMoisture: terrain.soilMoisture,
    terrain,
    maxMag,
    activeFires,
    riverDischargeMax: riverDischargeMax != null ? Math.round(riverDischargeMax) : null,
    riverFloodRisk,
    dhmRiver: nepalGov.dhmRiver,
    govAlerts: nepalGov.govAlerts,
    govIncidents: nepalGov.govIncidents,
    govSourceActive: nepalGov.govSourceActive,
    gdacsAlert,
  };
  cacheSet(key, result);
  return result;
}

function mapOsmKind(tags = {}) {
  if (['hospital', 'clinic', 'doctors', 'health_post', 'pharmacy'].includes(tags.amenity)) return 'hospital';
  if (['school', 'college', 'university'].includes(tags.amenity)) return 'school';
  if (['park', 'pitch', 'stadium', 'recreation_ground'].includes(tags.leisure) || tags.landuse === 'recreation_ground') return 'open_field';
  if (['community_centre', 'shelter', 'social_facility', 'townhall', 'place_of_worship'].includes(tags.amenity) || tags.emergency === 'assembly_point') return 'shelter';
  return 'evacuation';
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

const GENERIC_NAMES = new Set(['hospital', 'clinic', 'school', 'school ground', 'playground', 'college', 'university', 'temple', 'park', 'stadium', 'monastery', 'shelter', 'police']);
const isUsefulName = (name) => name && name.trim().length > 2 && !GENERIC_NAMES.has(name.toLowerCase().trim());

async function queryPhotonSafePlaces(lat, lon, deltaDeg = 0.14) {
  const bbox = `${lon - deltaDeg},${lat - deltaDeg},${lon + deltaDeg},${lat + deltaDeg}`;
  const queries = [
    { q: 'hospital', kind: 'hospital' },
    { q: 'school', kind: 'school' },
    { q: 'monastery', kind: 'shelter' },
    { q: 'park', kind: 'open_field' },
  ];
  const batches = await Promise.allSettled(
    queries.map(async ({ q, kind }) => {
      const url = `https://photon.komoot.io/api/?q=${q}&lat=${lat}&lon=${lon}&bbox=${bbox}&limit=8`;
      const resp = await fetch(url, { signal: AbortSignal.timeout(3500) });
      if (!resp.ok) return [];
      const data = await resp.json();
      return (data?.features ?? []).flatMap(f => {
        const p = f.properties ?? {};
        const [pLon, pLat] = f.geometry?.coordinates ?? [];
        if (!isUsefulName(p.name) || !Number.isFinite(pLat) || !Number.isFinite(pLon)) return [];
        if (['highway', 'route', 'waterway'].includes(p.osm_key) || p.osm_value === 'veterinary') return [];
        return [{
          id: `ph-${p.osm_id || `${kind}-${pLat.toFixed(4)}`}`,
          source: 'osm',
          kind: p.osm_key === 'amenity' ? mapOsmKind({ amenity: p.osm_value }) : kind,
          name: p.name,
          name_i18n: { en: p.name, ne: p.name },
          lat: pLat,
          lon: pLon,
          capacity: null,
          active: 1,
          dist: haversineMetres(lat, lon, pLat, pLon),
        }];
      });
    })
  );
  const seen = new Set();
  const out = [];
  for (const res of batches) {
    if (res.status !== 'fulfilled') continue;
    for (const item of res.value) {
      const norm = item.name.toLowerCase().trim();
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push(item);
    }
  }
  return out.sort((a, b) => a.dist - b.dist).slice(0, 18);
}

async function queryNominatimSafePlaces(lat, lon, deltaDeg = 0.15) {
  const viewbox = `${lon - deltaDeg},${lat + deltaDeg},${lon + deltaDeg},${lat - deltaDeg}`;
  const queries = [
    { q: 'hospital', kind: 'hospital' },
    { q: 'school', kind: 'school' },
    { q: 'monastery', kind: 'shelter' },
  ];

  const seen = new Set();
  const out = [];
  for (const { q, kind } of queries) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&viewbox=${viewbox}&bounded=1&countrycodes=np&accept-language=en&limit=6`;
      const resp = await fetch(url, {
        headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)' },
        signal: AbortSignal.timeout(3500),
      });
      if (resp.ok) {
        const rows = await resp.json();
        for (const r of rows ?? []) {
          const pLat = parseFloat(r.lat);
          const pLon = parseFloat(r.lon);
          const name = r.name || r.display_name?.split(',')[0] || q;
          if (!isUsefulName(name) || !Number.isFinite(pLat) || !Number.isFinite(pLon)) continue;
          if (['highway', 'route'].includes(r.class)) continue;
          const cacheKey = name.toLowerCase().trim();
          if (seen.has(cacheKey)) continue;
          seen.add(cacheKey);
          out.push({
            id: `nom-${r.osm_id || `${kind}-${pLat.toFixed(4)}`}`,
            source: 'osm',
            kind,
            name,
            name_i18n: { en: name, ne: name },
            lat: pLat,
            lon: pLon,
            capacity: null,
            active: 1,
            dist: haversineMetres(lat, lon, pLat, pLon),
          });
        }
      }
    } catch {}
    await sleep(220);
  }
  return out.sort((a, b) => a.dist - b.dist).slice(0, 18);
}

async function queryOverpass(lat, lon, radiusM = 10000) {
  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ];
  const q = `[out:json][timeout:8];(nwr["amenity"~"hospital|clinic|doctors|health_post|pharmacy|community_centre|shelter|school|college|townhall|police|place_of_worship"](around:${radiusM},${lat},${lon});nwr["leisure"~"park|pitch|stadium|recreation_ground"](around:${radiusM},${lat},${lon});nwr["emergency"="assembly_point"](around:${radiusM},${lat},${lon}););out center 35;`;

  for (const endpoint of endpoints) {
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)',
        },
        body: 'data=' + encodeURIComponent(q),
        signal: AbortSignal.timeout(8500),
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const seenNames = new Set();
      const places = [];
      for (const el of data?.elements ?? []) {
        const pLat = el.lat ?? el.center?.lat;
        const pLon = el.lon ?? el.center?.lon;
        if (!Number.isFinite(pLat) || !Number.isFinite(pLon)) continue;
        const tags = el.tags ?? {};
        const enName = tags['name:en'] || tags.name;
        const neName = tags['name:ne'] || tags.name;
        if (!isUsefulName(enName)) continue;
        const norm = enName.toLowerCase().trim();
        if (seenNames.has(norm)) continue;
        seenNames.add(norm);
        places.push({
          id: `osm-${el.type}-${el.id}`,
          source: 'osm',
          kind: mapOsmKind(tags),
          name: enName,
          name_i18n: { en: enName, ne: neName || enName },
          lat: pLat,
          lon: pLon,
          capacity: null,
          active: 1,
          dist: haversineMetres(lat, lon, pLat, pLon),
        });
      }
      if (places.length > 0) return places.sort((a, b) => a.dist - b.dist).slice(0, 18);
    } catch {}
  }
  return [];
}

export async function fetchOsmSafePlaces(lat, lon) {
  const key = `osm4:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = cacheGet(key, 6 * CACHE_TTL_MS);
  if (cached && cached.length > 0) return cached;

  // 1. Overpass nwr (nodes/ways/relations) with automatic mirror fallback
  let places = await queryOverpass(lat, lon, 10000);
  if (places.length >= 3) {
    cacheSet(key, places);
    return places;
  }

  // 2. Photon Komoot bbox discovery (fast, independent rate pool, works well in hills/mountains)
  const photonPlaces = await queryPhotonSafePlaces(lat, lon, 0.16);
  places = [...places, ...photonPlaces];
  if (places.length < 3) {
    // 3. Sequential Nominatim adaptive widening (~20km -> ~42km rural/Himalayan districts)
    let nomPlaces = await queryNominatimSafePlaces(lat, lon, 0.18);
    if (nomPlaces.length < 2) nomPlaces = await queryNominatimSafePlaces(lat, lon, 0.38);
    places = [...places, ...nomPlaces];
  }
  if (places.length < 2) {
    const widePhoton = await queryPhotonSafePlaces(lat, lon, 0.38);
    places = [...places, ...widePhoton];
  }

  const merged = places
    .filter((item, idx, arr) => arr.findIndex(x => x.name.toLowerCase() === item.name.toLowerCase()) === idx)
    .sort((a, b) => a.dist - b.dist)
    .slice(0, 18);

  if (merged.length > 0) cacheSet(key, merged);
  return merged;
}

export async function handleGeo(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method;

  // GET /api/geo/search?q=Lumbini
  if (path === '/api/geo/search' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const q = url.searchParams.get('q')?.trim() ?? '';
    if (!q || q.length < 2) return Response.json(err('validation.failed', 'Query too short.'), { status: 400 });

    try {
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&countrycodes=np&accept-language=en&limit=6`;
      const resp = await fetch(nomUrl, {
        headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)' },
        signal: AbortSignal.timeout(6000),
      });
      if (!resp.ok) return Response.json({ results: [] });
      const rows = await resp.json();
      return Response.json({
        results: (rows ?? []).map(r => ({
          name: r.display_name,
          shortName: r.name || r.display_name?.split(',')[0],
          lat: parseFloat(r.lat),
          lon: parseFloat(r.lon),
        })),
      });
    } catch {
      return Response.json({ results: [] });
    }
  }

  // GET /api/geo/context?lat=...&lon=...
  if (path === '/api/geo/context' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const lat = parseFloat(url.searchParams.get('lat') ?? device.cell_lat ?? '27.7172');
    const lon = parseFloat(url.searchParams.get('lon') ?? device.cell_lon ?? '85.3240');

    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return Response.json(err('validation.failed', 'Invalid coordinates.'), { status: 400 });
    }

    const supabase = getDb(env);
    const cfg = await getConfig(supabase);

    const [{ data: dbPoints }, { data: alerts }, area, telemetry, osmPoints] = await Promise.all([
      supabase.from('safe_points').select('*').eq('active', 1),
      supabase.from('alerts').select('*').in('status', ['queued', 'dispatching', 'active']).gt('expires_at', new Date().toISOString()),
      fetchNominatimArea(lat, lon),
      fetchLocalTelemetry(lat, lon, cfg),
      fetchOsmSafePlaces(lat, lon),
    ]);

    const localDbPoints = (dbPoints ?? [])
      .map(sp => ({
        ...sp,
        source: 'verified',
        name_i18n: parseJsonSafe(sp.name_i18n, { en: sp.name, ne: sp.name }),
        dist: haversineMetres(lat, lon, sp.lat, sp.lon),
      }))
      .filter(sp => sp.dist <= 35000);

    const combined = [...localDbPoints, ...osmPoints]
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 20);

    const localAlerts = (alerts ?? []).filter(a => isInAudience({ cell_lat: lat, cell_lon: lon }, a));
    const evacCacheKey = `evac:${lat.toFixed(2)},${lon.toFixed(2)}:${localAlerts.map(a => a.id).join(',')}`;
    let evacuationPlan = cacheGet(evacCacheKey, 15 * 60 * 1000);
    if (!evacuationPlan) {
      evacuationPlan = await suggestEvacuationWithAI(env, {
        areaName: area.name,
        lat,
        lon,
        telemetry,
        activeAlerts: localAlerts,
        safePoints: combined,
      });
      cacheSet(evacCacheKey, evacuationPlan);
    }

    return Response.json({
      area,
      telemetry,
      safePoints: combined,
      evacuationPlan,
      coordinates: { lat, lon },
    });
  }

  // GET /api/geo/route?fromLat=...&fromLon=...&toLat=...&toLon=...
  if (path === '/api/geo/route' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const fromLat = parseFloat(url.searchParams.get('fromLat'));
    const fromLon = parseFloat(url.searchParams.get('fromLon'));
    const toLat = parseFloat(url.searchParams.get('toLat'));
    const toLon = parseFloat(url.searchParams.get('toLon'));

    if (![fromLat, fromLon, toLat, toLon].every(Number.isFinite)) {
      return Response.json(err('validation.failed', 'Invalid coordinates for route.'), { status: 400 });
    }

    const cacheKey = `osrm2:${fromLat.toFixed(4)},${fromLon.toFixed(4)}->${toLat.toFixed(4)},${toLon.toFixed(4)}`;
    const cached = cacheGet(cacheKey, CACHE_TTL_MS);
    if (cached) return Response.json(cached);

    const routeProviders = [
      {
        url: `https://routing.openstreetmap.de/routed-foot/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`,
        useProviderDuration: true,
      },
      {
        url: `https://router.project-osrm.org/route/v1/foot/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`,
        useProviderDuration: false,
      },
      {
        url: `https://routing.openstreetmap.de/routed-car/route/v1/driving/${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`,
        useProviderDuration: false,
      },
    ];

    for (const provider of routeProviders) {
      try {
        const resp = await fetch(provider.url, {
          headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)' },
          signal: AbortSignal.timeout(6500),
        });
        if (!resp.ok) continue;
        const data = await resp.json();
        const route = data?.routes?.[0];
        if (route?.geometry?.coordinates?.length >= 2) {
          const distM = Math.round(route.distance);
          const durationMin = provider.useProviderDuration && Number.isFinite(route.duration)
            ? Math.max(1, Math.round(route.duration / 60))
            : Math.max(1, Math.round(distM / 80));
          const result = {
            source: 'osrm',
            distanceM: distM,
            durationMin,
            coordinates: route.geometry.coordinates.map(([lo, la]) => [la, lo]),
          };
          cacheSet(cacheKey, result);
          return Response.json(result);
        }
      } catch {}
    }

    const directM = Math.round(haversineMetres(fromLat, fromLon, toLat, toLon));
    return Response.json({
      source: 'fallback',
      distanceM: directM,
      durationMin: Math.max(1, Math.round(directM / 80)),
      coordinates: [[fromLat, fromLon], [toLat, toLon]],
    });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
