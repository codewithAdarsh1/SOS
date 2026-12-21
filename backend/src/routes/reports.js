// routes/reports.js — Hazard reports + Groq AI spam triage — Workers-compatible
import { z } from 'zod';
import { getDb, getConfig } from '../db.js';
import { requireDevice, requireStaff, err } from '../auth.js';
import { scoreCluster, computeTrust, proximityFeature, freshnessFeature, haversineMetres } from '../core/scoring.js';
import { writeAudit } from '../core/audit.js';
import { broadcastQueueUpdate } from '../sse.js';
import { triageReportWithAI } from '../core/groq.js';
import { runAutonomousThreatScan } from '../core/aiMonitor.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => chars[b % chars.length]).join('');
}

export async function handleReports(request, env, ctx, url) {
  const seg = url.pathname.split('/').filter(Boolean); // ['api','reports',...]
  const sub = seg[2]; // 'mine' | 'queue' | ':id'
  const action = seg[3]; // 'status' | 'review'
  const method = request.method;

  // POST /api/reports
  if (method === 'POST' && !sub) {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const schema = z.object({
      hazard: z.enum(['flood', 'landslide', 'earthquake', 'fire', 'road_blocked', 'other']),
      lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180),
      devLat: z.number().optional(), devLon: z.number().optional(),
      description: z.string().max(500).optional(),
      clientCreatedAt: z.string().datetime({ offset: true }),
    });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid report.', parsed.error), { status: 400 });

    const supabase = getDb(env);
    const cfg = await getConfig(supabase);
    const { hazard, lat, lon, devLat, devLon, description, clientCreatedAt } = parsed.data;
    const id = nanoid();
    await supabase.from('reports').insert({ id, device_id: device.id, hazard, lat, lon, dev_lat: devLat ?? null, dev_lon: devLon ?? null, description: description ?? null, client_created_at: clientCreatedAt });

    const clusterRadius = cfg.cluster_radius_m ?? 750;
    const clusterWindow = cfg.cluster_window_min ?? 30;
    const windowStart = new Date(Date.now() - clusterWindow * 60000).toISOString();
    const { data: nearbyRaw } = await supabase.from('reports')
      .select('id, lat, lon, dev_lat, dev_lon, device_id, cluster_id, devices!inner(trust, confirmed, rejected, role)')
      .eq('hazard', hazard).in('status', ['pending', 'triaged']).gte('created_at', windowStart).neq('id', id);
    const nearby = (nearbyRaw ?? []).map(r => ({ ...r, trust: r.devices?.trust ?? 0.5, device_role: r.devices?.role, confirmed: r.devices?.confirmed ?? 0, rejected: r.devices?.rejected ?? 0 }));
    const cluster = [{ id, lat, lon, dev_lat: devLat, dev_lon: devLon, device_id: device.id, trust: device.trust, device_role: device.role }, ...nearby.filter(r => haversineMetres(r.lat, r.lon, lat, lon) <= clusterRadius)];
    const clusterId = cluster.length > 1 ? (cluster.find(r => r.id !== id)?.cluster_id ?? nanoid()) : nanoid();
    const distinctReporters = new Set(cluster.map(r => r.device_id)).size;
    const trusts = cluster.map(r => parseFloat(r.trust ?? 0.5)).sort((a, b) => b - a).slice(0, 3);
    const meanTrust = trusts.reduce((a, b) => a + b, 0) / (trusts.length || 1);
    const ageMin = (Date.now() - new Date(clientCreatedAt).getTime()) / 60000;
    const freshness = freshnessFeature(ageMin);
    const meanProximity = cluster.reduce((sum, r) => { if (!r.dev_lat || !r.dev_lon) return sum; return sum + proximityFeature(r.dev_lat, r.dev_lon, lat, lon); }, 0) / cluster.length;
    const { data: latestDigest } = await supabase.from('digests').select('signals').order('generated_at', { ascending: false }).limit(1).single();
    let D = 0;
    if (latestDigest) { try { D = JSON.parse(latestDigest.signals)?.D ?? 0; } catch {} }

    const aiEnabled = String(cfg.ai_triage_enabled ?? 'true') !== 'false';
    const aiTriage = aiEnabled ? await triageReportWithAI(env, { hazard, description, lat, lon, distinctReporters, corroborationD: D }) : null;
    const penalty = aiTriage?.isLikelySpam ? (aiTriage.penaltySuggested ?? 30) : 0;
    const cfgWeights = typeof cfg.score_weights === 'string' ? JSON.parse(cfg.score_weights) : cfg.score_weights;
    const result = scoreCluster({ distinctReporters, meanTrust, meanProximity, corroborationD: D, mediaScore: 0, freshness, penalty, weights: cfgWeights ?? undefined });
    const detailPayload = { ...result, ai: aiTriage };
    await supabase.from('reports').update({ cluster_id: clusterId, score: result.score, score_detail: JSON.stringify(detailPayload), status: 'triaged' }).eq('id', id);
    const otherIds = cluster.filter(c => c.id !== id).map(c => c.id);
    if (otherIds.length > 0) await supabase.from('reports').update({ cluster_id: clusterId }).in('id', otherIds);
    await writeAudit(supabase, { actor: device.id, role: device.role, action: 'report_created', entity: 'report', entityId: id, details: { hazard, score: result.score, tier: result.tier, aiSpam: aiTriage?.isLikelySpam ?? false } });
    const { data: staffDevices } = await supabase.from('devices').select('id').in('role', ['verifier', 'responder', 'admin']);
    ctx.waitUntil(broadcastQueueUpdate(env, (staffDevices ?? []).map(d => d.id), { reportId: id, clusterId, hazard, lat, lon, score: result.score, tier: result.tier, distinctReporters, ai: aiTriage }));
    const shouldTriggerAiScan = !aiTriage?.isLikelySpam && (result.score >= 45 || aiTriage?.recommendedTier === 'warning' || aiTriage?.recommendedTier === 'emergency');
    if (shouldTriggerAiScan) {
      ctx.waitUntil(runAutonomousThreatScan(device.id, 'system-report-trigger', env).catch(() => {}));
    }
    return Response.json({ id, score: result.score, tier: result.tier, clusterId, ai: aiTriage, aiScanTriggered: shouldTriggerAiScan }, { status: 201 });
  }

  // GET /api/reports/mine
  if (method === 'GET' && sub === 'mine') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data: reports } = await supabase.from('reports').select('id, hazard, lat, lon, description, created_at, status, score').eq('device_id', device.id).order('created_at', { ascending: false }).limit(20);
    return Response.json({ reports: reports ?? [] });
  }

  // GET /api/reports/queue
  if (method === 'GET' && sub === 'queue') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data: reports } = await supabase.from('reports').select('*, devices!inner(name, trust, role)').in('status', ['pending', 'triaged']).order('score', { ascending: false, nullsFirst: false }).order('created_at', { ascending: true }).limit(50);
    const clusterCounts = {};
    for (const r of reports ?? []) { const cid = r.cluster_id || r.id; if (!clusterCounts[cid]) clusterCounts[cid] = new Set(); clusterCounts[cid].add(r.device_id); }
    const mapped = (reports ?? []).map(r => { const cid = r.cluster_id || r.id; let parsedDetail = null; if (r.score_detail) { try { parsedDetail = JSON.parse(r.score_detail); } catch {} } return { ...r, reporter_name: r.devices?.name, reporter_trust: r.devices?.trust, reporter_role: r.devices?.role, distinct_reporters: clusterCounts[cid]?.size ?? 1, score_detail_parsed: parsedDetail, ai: parsedDetail?.ai ?? null, devices: undefined }; });
    return Response.json({ reports: mapped });
  }

  // GET /api/reports/:id/status
  if (method === 'GET' && action === 'status') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data: report } = await supabase.from('reports').select('id, status, score, reviewed_at').eq('id', sub).eq('device_id', device.id).single();
    if (!report) return Response.json(err('report.not_found', 'Report not found.'), { status: 404 });
    return Response.json({ report });
  }

  // POST /api/reports/:id/review
  if (method === 'POST' && action === 'review') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;
    const schema = z.object({ decision: z.enum(['confirm', 'reject', 'need_info']), note: z.string().max(500).optional() });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid decision.'), { status: 400 });
    const supabase = getDb(env);
    const { data: report } = await supabase.from('reports').select('*').eq('id', sub).single();
    if (!report) return Response.json(err('report.not_found', 'Report not found.'), { status: 404 });
    const statusMap = { confirm: 'confirmed', reject: 'rejected', need_info: 'pending' };
    const newStatus = statusMap[parsed.data.decision];
    await supabase.from('reports').update({ status: newStatus, reviewed_by: device.id, reviewed_at: new Date().toISOString() }).eq('id', report.id);
    if (parsed.data.decision === 'confirm' || parsed.data.decision === 'reject') {
      const { data: dev } = await supabase.from('devices').select('confirmed, rejected, role').eq('id', report.device_id).single();
      if (dev) {
        const confirmed = (dev.confirmed ?? 0) + (parsed.data.decision === 'confirm' ? 1 : 0);
        const rejected = (dev.rejected ?? 0) + (parsed.data.decision === 'reject' ? 1 : 0);
        const isStaff = ['verifier', 'responder', 'admin'].includes(dev.role);
        const trust = computeTrust(confirmed, rejected, isStaff);
        await supabase.from('devices').update({ confirmed, rejected, trust }).eq('id', report.device_id);
      }
    }
    await writeAudit(supabase, { actor: device.id, role: device.role, action: `report_${parsed.data.decision}ed`, entity: 'report', entityId: report.id, details: { note: parsed.data.note } });
    return Response.json({ ok: true, status: newStatus });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
