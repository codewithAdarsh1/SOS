// jobs/review.js — Dynamic telemetry review across all zones + user locations (Workers-compatible).
// node-cron removed; this is called from the Worker's scheduled() handler.
import { getDb, getConfig } from '../db.js';
import { fetchNominatimArea, fetchLocalTelemetry } from '../routes/geo.js';
import { runAutonomousThreatScan } from '../core/aiMonitor.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => chars[b % chars.length]).join('');
}

function buildDigestSummary(signals, zoneName) {
  const lines = [`Area: ${zoneName}`, `Generated: ${new Date().toLocaleString('en-NP')}`];
  lines.push('');
  lines.push(`Corroboration value D: ${signals.D.toFixed(2)} (threshold for watch: 0.5)`);
  if (signals.terrain) {
    lines.push(`Terrain: ${signals.terrain.terrainClass} · Elevation ${signals.terrain.elevationM}m · Slope ${signals.terrain.slopeDeg}°`);
    lines.push(`Cause analysis: ${signals.terrain.dominantRiskNote}`);
  }
  if (signals.rain3h > 0) lines.push(`Rain last 3 hours: ${signals.rain3h.toFixed(1)} mm`);
  if (signals.forecastRain6h > 0) lines.push(`Forecast next 6 hours: ${signals.forecastRain6h.toFixed(1)} mm`);
  if (signals.rain24h > 0) lines.push(`Rain last 24 hours: ${signals.rain24h.toFixed(1)} mm`);
  if (signals.windMaxKmh > 0) lines.push(`Max wind: ${signals.windMaxKmh} km/h`);
  if (signals.maxMag > 0) lines.push(`Largest earthquake: M${signals.maxMag}`);
  lines.push('');
  lines.push(signals.D >= 0.5
    ? 'Elevated weather+terrain signal detected — AI Watchdog evaluated alert criteria.'
    : 'Calm conditions across terrain and atmospheric sensors.');
  return lines.join('\n');
}

export async function runReview(env) {
  const supabase = getDb(env);
  const cfg = await getConfig(supabase);

  const [{ data: zones }, { data: devices }] = await Promise.all([
    supabase.from('zones').select('*').eq('active', 1),
    supabase.from('devices').select('cell_lat, cell_lon').not('cell_lat', 'is', null),
  ]);

  const targets = [];
  const seenCells = new Set();

  for (const z of zones ?? []) {
    seenCells.add(`${z.center_lat.toFixed(1)},${z.center_lon.toFixed(1)}`);
    targets.push({ zoneId: z.id, name: z.name, lat: z.center_lat, lon: z.center_lon });
  }

  for (const d of devices ?? []) {
    const key = `${Number(d.cell_lat).toFixed(1)},${Number(d.cell_lon).toFixed(1)}`;
    if (seenCells.has(key)) continue;
    seenCells.add(key);
    const nom = await fetchNominatimArea(d.cell_lat, d.cell_lon).catch(() => null);
    targets.push({ zoneId: `cell-${key}`, name: nom?.name || `Region ${key}`, lat: d.cell_lat, lon: d.cell_lon });
  }

  for (const target of targets.slice(0, 10)) {
    try {
      const signals = await fetchLocalTelemetry(target.lat, target.lon, cfg);
      const payload = { ...signals, area: target.name, fetchedAt: new Date().toISOString() };

      await supabase.from('data_snapshots').insert({
        id: nanoid(),
        zone_id: target.zoneId.startsWith('cell-') ? null : target.zoneId,
        source: 'open_meteo+elevation+usgs',
        payload: JSON.stringify(payload),
      });

      await supabase.from('digests').insert({
        id: nanoid(),
        zone_id: target.zoneId.startsWith('cell-') ? null : target.zoneId,
        signals: JSON.stringify(payload),
        summary: buildDigestSummary(signals, target.name),
      });

      console.log(`[review] ${target.name}: D=${signals.D.toFixed(2)}, rain3h=${signals.rain3h}mm, maxMag=${signals.maxMag}`);
    } catch (e) {
      console.error(`[review] Error for ${target.name}:`, e.message);
    }
  }

  // Run autonomous AI Threat Scan
  const scan = await runAutonomousThreatScan('cron-ai-watchdog', 'system', env).catch(() => null);
  if (scan) {
    console.log(`[ai-watchdog] areas=${scan.scannedAreas} proposals=${scan.proposalsCreated.length} bypass=${scan.emergencyBypassed.length}`);
  }
}
