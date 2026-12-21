// core/aiMonitor.js — Autonomous AI Threat Watchdog — Workers-compatible (env passed)
import { getDb, getConfig } from '../db.js';
import { fetchNominatimArea, fetchLocalTelemetry } from '../routes/geo.js';
import { evaluateAreaThreatWithAI } from './groq.js';
import { haversineMetres, isInAudience } from './scoring.js';
import { alertExpiresAt } from './stateMachine.js';
import { dispatchAlert } from '../webpush.js';
import { broadcastAlert, sendToDevices } from '../sse.js';
import { writeAudit } from './audit.js';
import { watchAlert } from '../do/ackWatcher.js';
import { clampHazardRadius } from './hazards.js';
import { parseStatusMeta } from './statusMeta.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => chars[b % chars.length]).join('');
}

export async function runAutonomousThreatScan(actorId = 'system-ai', actorRole = 'system', env) {
  const supabase = getDb(env);
  const cfg = await getConfig(supabase);
  const bypassAllowed = String(cfg.ai_autonomous_emergency_bypass ?? 'true') !== 'false';
  const nowIso = new Date().toISOString();

  const [{ data: zones }, { data: devices }, { data: openReports }, { data: activeOrPending }, { data: activeSosRows }] = await Promise.all([
    supabase.from('zones').select('*').eq('active', 1),
    supabase.from('devices').select('id, cell_lat, cell_lon, push_sub, perm_notify').not('cell_lat', 'is', null),
    supabase.from('reports').select('*').in('status', ['pending', 'triaged']).gte('created_at', new Date(Date.now() - 2 * 3600 * 1000).toISOString()),
    supabase.from('alerts').select('*').in('status', ['active', 'queued', 'dispatching', 'pending_approval']).gt('expires_at', nowIso),
    supabase.from('status').select('device_id, lat, lon, message').eq('state', 'need_help').gt('expires_at', nowIso),
  ]);

  const areas = [];
  const seenCells = new Set();

  for (const z of zones ?? []) {
    const key = `${z.center_lat.toFixed(1)},${z.center_lon.toFixed(1)}`;
    seenCells.add(key);
    areas.push({ name: z.name, lat: z.center_lat, lon: z.center_lon, defaultRadius: z.radius_m || 5000 });
  }

  for (const d of devices ?? []) {
    const key = `${Number(d.cell_lat).toFixed(1)},${Number(d.cell_lon).toFixed(1)}`;
    if (seenCells.has(key)) continue;
    seenCells.add(key);
    const nom = await fetchNominatimArea(d.cell_lat, d.cell_lon).catch(() => null);
    areas.push({ name: nom?.name || `Area ${key}`, lat: d.cell_lat, lon: d.cell_lon, defaultRadius: 4000 });
  }

  const assessments = [];
  const proposalsCreated = [];
  const emergencyBypassed = [];

  for (const area of areas.slice(0, 12)) {
    const telemetry = await fetchLocalTelemetry(area.lat, area.lon, cfg);
    const localReports = (openReports ?? [])
      .filter(r => haversineMetres(area.lat, area.lon, r.lat, r.lon) <= Math.max(area.defaultRadius, 5000))
      .map(r => { let parsed = null; try { parsed = r.score_detail ? JSON.parse(r.score_detail) : null; } catch {} return { ...r, ai: parsed?.ai }; });
    const activeSosCount = (activeSosRows ?? [])
      .filter(s => parseStatusMeta(s.message).notifyTarget !== 'family')
      .filter(s => s.lat && s.lon && haversineMetres(area.lat, area.lon, s.lat, s.lon) <= Math.max(area.defaultRadius, 5000))
      .length;

    const evalRes = await evaluateAreaThreatWithAI(env, { areaName: area.name, lat: area.lat, lon: area.lon, telemetry, clusterReports: localReports, activeSosCount, bypassAllowed });
    assessments.push({ area: area.name, lat: area.lat, lon: area.lon, telemetry, ...evalRes });

    if (evalRes.action === 'none') continue;

    const radiusM = clampHazardRadius(evalRes.hazard, evalRes.radiusM || area.defaultRadius, telemetry?.maxMag ?? 0);
    const duplicate = (activeOrPending ?? []).some(a => a.hazard === evalRes.hazard && haversineMetres(area.lat, area.lon, a.center_lat, a.center_lon) <= Math.max(radiusM, a.radius_m));
    if (duplicate) continue;

    const id = nanoid();
    const expiresAt = alertExpiresAt(evalRes.tier, cfg);
    const templateKey = `${evalRes.hazard}.${evalRes.tier}.v1`;

    if (evalRes.action === 'auto_emergency_bypass') {
      const alertRow = {
        id, tier: 'emergency', hazard: evalRes.hazard, template_key: `${evalRes.hazard}.emergency.v1`,
        params: JSON.stringify({ area: area.name }), center_lat: area.lat, center_lon: area.lon,
        radius_m: radiusM, is_drill: 0, issued_by: actorId, auto_rule: 'ai_emergency_bypass',
        approvals: JSON.stringify([{ device_id: 'ai-watchdog', role: 'ai_emergency_bypass', at: new Date().toISOString() }]),
        reason: JSON.stringify({ reason: evalRes.reasoning, ai: evalRes, telemetry }),
        expires_at: alertExpiresAt('emergency', cfg), status: 'active',
      };
      await supabase.from('alerts').insert(alertRow);
      await writeAudit(supabase, { actor: actorId, role: actorRole, action: 'ai_emergency_bypass_dispatched', entity: 'alert', entityId: id, details: { area: area.name, hazard: evalRes.hazard, reasoning: evalRes.reasoning } });
      const audience = (devices ?? []).filter(d => isInAudience(d, alertRow));
      if (audience.length > 0) {
        await Promise.allSettled([
          dispatchAlert(alertRow, audience, env),
          broadcastAlert(env, alertRow, audience.map(d => d.id)),
        ]);
      }
      await watchAlert(id, env);
      emergencyBypassed.push({ id, area: area.name, hazard: evalRes.hazard, audienceSize: audience.length, reasoning: evalRes.reasoning });
    } else if (evalRes.action === 'propose_admin') {
      const proposalRow = {
        id, tier: evalRes.tier === 'none' ? 'watch' : evalRes.tier, hazard: evalRes.hazard,
        template_key: templateKey, params: JSON.stringify({ area: area.name }),
        center_lat: area.lat, center_lon: area.lon, radius_m: radiusM, is_drill: 0,
        issued_by: actorId, auto_rule: 'ai_recommended', approvals: JSON.stringify([]),
        reason: JSON.stringify({ reason: evalRes.reasoning, ai: evalRes, telemetry }),
        expires_at: expiresAt, status: 'pending_approval',
      };
      await supabase.from('alerts').insert(proposalRow);
      await writeAudit(supabase, { actor: actorId, role: actorRole, action: 'ai_alert_proposed', entity: 'alert', entityId: id, details: { area: area.name, tier: proposalRow.tier, hazard: evalRes.hazard } });
      const { data: admins } = await supabase.from('devices').select('id').in('role', ['admin', 'verifier', 'responder']);
      await sendToDevices(env, (admins ?? []).map(a => a.id), 'ai_proposal', { alertId: id, area: area.name, tier: proposalRow.tier, hazard: evalRes.hazard, reasoning: evalRes.reasoning });
      proposalsCreated.push({ id, area: area.name, tier: proposalRow.tier, hazard: evalRes.hazard, reasoning: evalRes.reasoning });
    }
  }

  return { scannedAreas: assessments.length, proposalsCreated, emergencyBypassed, assessments, scannedAt: new Date().toISOString() };
}
