// utils/alerts.js — Alert localization, geospatial & JSON helpers

/** Parse a JSON string or object safely */
export function parseJsonSafe(val, fallback) {
  if (val == null) return fallback;
  if (typeof val !== 'string') return val;
  try { return JSON.parse(val); } catch { return fallback; }
}

/** Get localized display name for zone/safe_point with name_i18n */
export function localizedName(item, lang = 'ne') {
  if (!item) return '';
  const i18n = parseJsonSafe(item.name_i18n, {});
  return i18n?.[lang] || i18n?.en || i18n?.ne || item.name || '';
}

/** Resolve human-readable headline, action, and TTS text from bootstrap templates */
export function resolveAlertCopy(alert, templates = [], lang = 'ne') {
  if (!alert) return { headline: '', action: '', ttsText: '', reasonText: '' };

  const key = alert.template_key ?? alert.templateKey;
  const tpl =
    templates.find(t => t.key === key && t.lang === lang) ||
    templates.find(t => t.key === key && t.lang === 'en') ||
    templates.find(t => t.key === key);

  const reasonObj = parseJsonSafe(alert.reason, {});
  const reasonText = typeof reasonObj === 'string'
    ? reasonObj
    : (reasonObj?.reason || (reasonObj?.sos ? 'Community SOS triggered nearby' : ''));

  const headline = tpl?.headline || alert.title || formatFallbackKey(key, alert.hazard, alert.tier);
  const action = tpl?.action || alert.body || '';
  const ttsText = tpl?.tts_text || `${headline}. ${action}`;

  return { headline, action, ttsText, reasonText };
}

function formatFallbackKey(key, hazard, tier) {
  if (key && key.includes('.')) {
    const parts = key.split('.');
    return `${parts[0].replace('_', ' ').toUpperCase()} — ${parts[1]?.toUpperCase() || ''}`;
  }
  return `${(hazard || 'Alert').toUpperCase()} ${(tier || '').toUpperCase()}`.trim();
}

/** Parse route polyline into Leaflet [[lat, lon], ...] positions */
export function parseRouteLine(line) {
  const raw = parseJsonSafe(line, null);
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw.filter(pt => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(pt[0]) && Number.isFinite(pt[1]));
  }
  if (Array.isArray(raw.coordinates)) {
    return raw.coordinates.map(([lon, lat]) => [lat, lon]);
  }
  return [];
}

/** Haversine distance in metres */
export function haversineMetres(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function formatDistance(m) {
  if (!Number.isFinite(m)) return '';
  return m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.round(m)} m`;
}

/** Cardinal compass direction from (lat1,lon1) to (lat2,lon2) */
export function compassDirection(lat1, lon1, lat2, lon2) {
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const y = Math.sin(dLon) * Math.cos((lat2 * Math.PI) / 180);
  const x =
    Math.cos((lat1 * Math.PI) / 180) * Math.sin((lat2 * Math.PI) / 180) -
    Math.sin((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.cos(dLon);
  const deg = ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  return dirs[Math.round(deg / 45) % 8];
}
