// routes/ai.js — Groq AI Assistant & Command endpoints — Workers handler
import { z } from 'zod';
import { getDb, getConfig } from '../db.js';
import { requireDevice, requireStaff, requireRole, err } from '../auth.js';
import {
  isGroqConfigured,
  getGroqModel,
  draftAlertWithAI,
  buildSituationBriefWithAI,
  getSafetyAdviceWithAI,
  suggestEvacuationWithAI,
} from '../core/groq.js';
import { runAutonomousThreatScan } from '../core/aiMonitor.js';
import { fetchNominatimArea, fetchLocalTelemetry, fetchOsmSafePlaces } from './geo.js';
import { haversineMetres, isInAudience } from '../core/scoring.js';

export async function handleAi(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method;

  // GET /api/ai/status — check whether Groq AI is active (staff)
  if (path === '/api/ai/status' && method === 'GET') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;

    return Response.json({
      configured: isGroqConfigured(env),
      model: getGroqModel(env),
    });
  }

  // POST /api/ai/draft-alert — AI Draft & Unnecessary-Alert Check (Verifier / Responder / Admin)
  if (path === '/api/ai/draft-alert' && method === 'POST') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      hazard: z.string(),
      tier: z.enum(['watch', 'warning', 'emergency']),
      areaName: z.string().optional(),
      lat: z.number().optional(),
      lon: z.number().optional(),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid parameters.'), { status: 400 });

    const supabase = getDb(env);
    const { hazard, tier, areaName } = parsed.data;
    const [{ data: reports }, { data: digest }] = await Promise.all([
      supabase.from('reports').select('description, score, hazard').eq('hazard', hazard).in('status', ['pending', 'triaged']).limit(5),
      supabase.from('digests').select('signals').order('generated_at', { ascending: false }).limit(1).maybeSingle(),
    ]);

    let telemetry = {};
    if (digest?.signals) {
      try { telemetry = JSON.parse(digest.signals); } catch {}
    }

    const draft = await draftAlertWithAI(env, { hazard, tier, areaName, reports: reports ?? [], telemetry });
    return Response.json(draft);
  }

  // POST /api/ai/situation-brief — Admin/Responder executive brief
  if (path === '/api/ai/situation-brief' && method === 'POST') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const nowIso = new Date().toISOString();

    const [
      { count: totalDevices },
      { data: pendingReports },
      { data: activeAlerts },
      { count: activeSos },
      { data: recentDigests },
    ] = await Promise.all([
      supabase.from('devices').select('*', { count: 'exact', head: true }),
      supabase.from('reports').select('hazard, description, score').in('status', ['pending', 'triaged']).order('created_at', { ascending: false }).limit(10),
      supabase.from('alerts').select('tier, hazard, radius_m, issued_at').in('status', ['active', 'queued', 'dispatching']).gt('expires_at', nowIso),
      supabase.from('status').select('*', { count: 'exact', head: true }).eq('state', 'need_help').gt('expires_at', nowIso),
      supabase.from('digests').select('signals, generated_at').order('generated_at', { ascending: false }).limit(2),
    ]);

    const stats = {
      totalDevices: totalDevices ?? 0,
      activeAlerts: activeAlerts?.length ?? 0,
      activeEmergency: (activeAlerts ?? []).filter(a => a.tier === 'emergency').length,
      activeSos: activeSos ?? 0,
    };

    const result = await buildSituationBriefWithAI(env, {
      stats,
      pendingReports: pendingReports ?? [],
      activeAlerts: activeAlerts ?? [],
      recentDigests: recentDigests ?? [],
    });
    return Response.json({ ...result, stats });
  }

  // POST /api/ai/scan-threats — Autonomous AI Threat Watchdog across all zones + active Nepal regions
  if (path === '/api/ai/scan-threats' && method === 'POST') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;

    try {
      const result = await runAutonomousThreatScan(device.id, device.role, env);
      return Response.json(result);
    } catch (e) {
      console.error('[ai/scan-threats]', e);
      return Response.json(err('ai.scan_failed', 'Failed to complete AI threat scan.'), { status: 500 });
    }
  }

  // POST /api/ai/safety-advice — Citizen safety advice for a hazard & nearby safe place
  if (path === '/api/ai/safety-advice' && method === 'POST') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      areaName: z.string().optional(),
      hazard: z.string().optional().default('flood'),
      nearestSafeName: z.string().optional(),
      distanceText: z.string().optional(),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid parameters.'), { status: 400 });

    const result = await getSafetyAdviceWithAI(env, parsed.data);
    return Response.json(result);
  }

  // POST /api/ai/evacuate — Real-time AI safety check & optimal evacuation plan for ANY location in Nepal
  if (path === '/api/ai/evacuate' && method === 'POST') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const lat = parseFloat(body?.lat ?? device.cell_lat ?? '27.7172');
    const lon = parseFloat(body?.lon ?? device.cell_lon ?? '85.3240');
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      return Response.json(err('validation.failed', 'Invalid coordinates.'), { status: 400 });
    }

    const supabase = getDb(env);
    const cfg = await getConfig(supabase);
    const [area, telemetry, osmPoints, { data: dbPoints }, { data: alerts }] = await Promise.all([
      fetchNominatimArea(lat, lon),
      fetchLocalTelemetry(lat, lon, cfg),
      fetchOsmSafePlaces(lat, lon),
      supabase.from('safe_points').select('*').eq('active', 1),
      supabase.from('alerts').select('*').in('status', ['active', 'queued', 'dispatching']).gt('expires_at', new Date().toISOString()),
    ]);

    const localDb = (dbPoints ?? [])
      .map(sp => ({ ...sp, source: 'verified', dist: haversineMetres(lat, lon, sp.lat, sp.lon) }))
      .filter(sp => sp.dist <= 35000);
    const safePoints = [...localDb, ...osmPoints].sort((a, b) => a.dist - b.dist).slice(0, 15);
    const localAlerts = (alerts ?? []).filter(a => isInAudience({ cell_lat: lat, cell_lon: lon }, a));

    const plan = await suggestEvacuationWithAI(env, {
      areaName: area.name,
      lat,
      lon,
      telemetry,
      activeAlerts: localAlerts,
      safePoints,
    });
    return Response.json({ area, telemetry, plan });
  }

  // PUT /api/ai/key — Runtime key override not supported on Workers
  if (path === '/api/ai/key' && method === 'PUT') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    return Response.json({
      error: 'Runtime key override not supported on Cloudflare Workers. Update the GROQ_API_KEY secret and redeploy: npx wrangler secret put GROQ_API_KEY',
    }, { status: 501 });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
