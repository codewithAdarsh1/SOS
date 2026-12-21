// core/scoring.js — Section 8B: Report scoring (pure function)
// All weights and thresholds are configurable via config (Section 19.1)

/** Haversine distance in metres */
export function haversineMetres(lat1, lon1, lat2, lon2) {
  const R = 6371000;
  const toRad = (x) => (x * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/**
 * Section 8B: Compute a cluster score.
 * @param {Object} params
 * @param {number} params.distinctReporters - n (distinct users)
 * @param {number} params.meanTrust - T (mean trust of top 3 reporters, 0-1)
 * @param {number} params.meanProximity - P (0-1)
 * @param {number} params.corroborationD - D from data review (0-1)
 * @param {number} params.mediaScore - M (0-1; 1 if photo, 0 if not)
 * @param {number} params.freshness - F (0.5^(ageMin/30))
 * @param {number} params.penalty - total penalties (sum of -30, -10 etc.)
 * @param {Object} [weights] - optional override {n,t,p,d,m,f}
 * @returns {{ score: number, features: Object, tier: string }}
 */
export function scoreCluster({
  distinctReporters,
  meanTrust,
  meanProximity,
  corroborationD,
  mediaScore,
  freshness,
  penalty = 0,
  weights = { n: 30, t: 20, p: 10, d: 20, m: 10, f: 10 },
}) {
  const f_n = Math.min(distinctReporters, 5) / 5;
  const f_t = meanTrust;
  const f_p = meanProximity;
  const f_d = corroborationD;
  const f_m = mediaScore;
  const f_f = freshness;

  const raw =
    weights.n * f_n +
    weights.t * f_t +
    weights.p * f_p +
    weights.d * f_d +
    weights.m * f_m +
    weights.f * f_f;

  const score = Math.max(0, Math.min(100, raw - penalty));
  const corroborated = distinctReporters >= 3 || corroborationD >= 0.5;

  let tier = 'none';
  if (score >= 75) tier = 'emergency_candidate';
  else if (score >= 60 && corroborated) tier = 'auto_warning';
  else if (score >= 55) tier = 'warning_candidate';
  else if (score >= 30) tier = 'watch';

  return {
    score,
    features: { f_n, f_t, f_p, f_d, f_m, f_f },
    penalty,
    corroborated,
    tier,
  };
}

/**
 * Section 8C: Trust score
 * trust = clamp(0.05, 0.95, (confirmed + 1) / (confirmed + rejected + 2))
 */
export function computeTrust(confirmed, rejected, isStaff = false) {
  const trust = Math.max(0.05, Math.min(0.95, (confirmed + 1) / (confirmed + rejected + 2)));
  if (isStaff) return Math.max(trust, 0.8);
  return trust;
}

/**
 * Section 8E: Data corroboration value D
 */
export function computeCorroboration({ rain3hMm, rain24hMm, maxQuakeMag, newsItems, cfg }) {
  const r3threshold = cfg?.rain_3h_mm ?? 50;
  const r24threshold = cfg?.rain_24h_mm ?? 120;
  const qWatchMag = cfg?.quake_watch_mag ?? 4.5;
  const qAlertMag = cfg?.quake_alert_mag ?? 5.5;

  let rainSignal = 0;
  if (rain3hMm >= r3threshold) rainSignal = 1.0;
  else if (rain24hMm >= r24threshold || rain3hMm >= r3threshold * 0.5) rainSignal = 0.5;

  let quakeSignal = 0;
  if (maxQuakeMag >= qAlertMag) quakeSignal = 1.0;
  else if (maxQuakeMag >= qWatchMag) quakeSignal = 0.5;

  const newsSignal = Math.min(0.1, 0.05 * (newsItems ?? 0));

  const D = Math.max(0, Math.min(1, Math.max(rainSignal, quakeSignal) + newsSignal));
  return { D, rainSignal, quakeSignal, newsSignal };
}

/**
 * Haversine check for audience (Section 20.11, 8A hackathon)
 * Returns true if device is within alertRadiusM + 1500 m of the alert centre
 */
export function isInAudience(device, alert) {
  if (device.cell_lat == null || device.cell_lon == null) return false;
  const dist = haversineMetres(device.cell_lat, device.cell_lon, alert.center_lat, alert.center_lon);
  return dist <= alert.radius_m + 1500;
}

/**
 * Proximity feature: max(0, 1 - d/2000) where d is metres between reporter and hazard
 */
export function proximityFeature(reporterLat, reporterLon, hazardLat, hazardLon) {
  const d = haversineMetres(reporterLat, reporterLon, hazardLat, hazardLon);
  return Math.max(0, 1 - d / 2000);
}

/**
 * Freshness feature: 0.5^(ageInMinutes / 30)
 */
export function freshnessFeature(ageInMinutes) {
  return Math.pow(0.5, ageInMinutes / 30);
}
