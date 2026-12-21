// routes/zones.js — Zones, safe points, routes, geo-filtered bootstrap, rich Admin APIs — Workers handler
import { z } from 'zod';
import { getDb, getConfig } from '../db.js';
import { requireDevice, requireRole, err } from '../auth.js';
import { writeAudit, verifyAuditChain } from '../core/audit.js';
import { isInAudience } from '../core/scoring.js';
import { isGroqConfigured, getGroqModel } from '../core/groq.js';
import { runReview } from '../jobs/review.js';
import { parseStatusMeta } from '../core/statusMeta.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return Array.from(buf).map(b => chars[b % chars.length]).join('');
}

function safeParseJson(val, fallback) {
  if (val == null) return fallback;
  if (typeof val !== 'string') return val;
  try { return JSON.parse(val); } catch { return fallback; }
}

function normalizeSafePoint(sp) {
  return { ...sp, name_i18n: safeParseJson(sp.name_i18n, {}) };
}

function normalizeZone(z) {
  return {
    ...z,
    name_i18n: safeParseJson(z.name_i18n, {}),
    hazards: safeParseJson(z.hazards, []),
    config: safeParseJson(z.config, {}),
  };
}

function normalizeRoute(r) {
  return { ...r, line: safeParseJson(r.line, []) };
}

export async function handleZones(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method;

  // GET /api/bootstrap
  if (path === '/api/bootstrap' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const isStaff = ['verifier', 'responder', 'admin'].includes(device.role);
    const devLat = parseFloat(url.searchParams.get('lat')) || device.cell_lat;
    const devLon = parseFloat(url.searchParams.get('lon')) || device.cell_lon;

    const [
      { data: zones },
      { data: safePoints },
      { data: routes },
      { data: templates },
      { data: activeAlerts },
      { data: latestDigest },
      cfg,
    ] = await Promise.all([
      supabase.from('zones').select('*').eq('active', 1),
      supabase.from('safe_points').select('*').eq('active', 1),
      supabase.from('routes').select('*'),
      supabase.from('templates').select('*'),
      supabase.from('alerts').select('*')
        .in('status', ['queued', 'dispatching', 'active'])
        .neq('template_key', 'any.cancelled.v1')
        .gt('expires_at', new Date().toISOString())
        .order('issued_at', { ascending: false }),
      supabase.from('digests').select('generated_at, signals, summary').order('generated_at', { ascending: false }).limit(1).maybeSingle(),
      getConfig(supabase),
    ]);

    const relevantAlerts = (activeAlerts ?? []).filter(a => {
      if (devLat && devLon) return isInAudience({ cell_lat: devLat, cell_lon: devLon }, a);
      return isStaff;
    });

    return Response.json({
      zones: (zones ?? []).map(normalizeZone),
      safePoints: (safePoints ?? []).map(normalizeSafePoint),
      routes: (routes ?? []).map(normalizeRoute),
      templates: templates ?? [],
      activeAlerts: relevantAlerts,
      latestDigest: latestDigest ? { ...latestDigest, signals: safeParseJson(latestDigest.signals, {}) } : null,
      config: {
        clusterRadiusM: cfg.cluster_radius_m ?? 750,
        expiryHours: cfg.expiry_hours ?? { watch: 3, warning: 6, emergency: 12 },
      },
    });
  }

  // GET /api/zones
  if (path === '/api/zones' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const [{ data: zones }, { data: safePoints }, { data: routes }] = await Promise.all([
      supabase.from('zones').select('*').eq('active', 1),
      supabase.from('safe_points').select('*').eq('active', 1),
      supabase.from('routes').select('*'),
    ]);
    return Response.json({
      zones: (zones ?? []).map(normalizeZone),
      safePoints: (safePoints ?? []).map(normalizeSafePoint),
      routes: (routes ?? []).map(normalizeRoute),
    });
  }

  // GET /api/admin/overview
  if (path === '/api/admin/overview' && method === 'GET') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    const nowIso = new Date().toISOString();
    const dayAgoIso = new Date(Date.now() - 24 * 3600 * 1000).toISOString();

    const [
      { count: totalDevices },
      { count: activeDevices24h },
      { data: reports },
      { data: alerts },
      { data: activeSosRows },
      { data: safePointsData },
      { data: zonesData },
      { data: digests },
      chain,
    ] = await Promise.all([
      supabase.from('devices').select('*', { count: 'exact', head: true }),
      supabase.from('devices').select('*', { count: 'exact', head: true }).gte('last_seen', dayAgoIso),
      supabase.from('reports').select('status, hazard'),
      supabase.from('alerts').select('id, status, tier, hazard, center_lat, center_lon, radius_m, params, auto_rule, reason, issued_at, expires_at').order('issued_at', { ascending: false }).limit(50),
      supabase.from('status').select('device_id, message').eq('state', 'need_help').gt('expires_at', nowIso),
      supabase.from('safe_points').select('id').eq('active', 1),
      supabase.from('zones').select('id').eq('active', 1),
      supabase.from('digests').select('zone_id, generated_at, signals, summary').order('generated_at', { ascending: false }).limit(3),
      verifyAuditChain(supabase),
    ]);

    const activeSos = (activeSosRows ?? []).filter(s => parseStatusMeta(s.message).notifyTarget !== 'family').length;

    const reportStats = { total: (reports ?? []).length, pending: 0, confirmed: 0, rejected: 0 };
    for (const r of reports ?? []) {
      if (r.status === 'pending' || r.status === 'triaged') reportStats.pending++;
      else if (r.status === 'confirmed') reportStats.confirmed++;
      else if (r.status === 'rejected') reportStats.rejected++;
    }

    const normalizeAlertRow = (a) => ({
      ...a,
      params: safeParseJson(a.params, {}),
      reason: safeParseJson(a.reason, {}),
    });

    const activeAlerts = (alerts ?? []).filter(a => ['queued', 'dispatching', 'active'].includes(a.status) && new Date(a.expires_at).getTime() > Date.now());
    const pendingApproval = (alerts ?? []).filter(a => a.status === 'pending_approval' && new Date(a.expires_at).getTime() > Date.now());
    const aiBypassedAlerts = activeAlerts.filter(a => a.auto_rule === 'ai_emergency_bypass');

    return Response.json({
      kpis: {
        totalDevices: totalDevices ?? 0,
        activeDevices24h: activeDevices24h ?? 0,
        reports: reportStats,
        activeAlerts: activeAlerts.length,
        pendingApprovals: pendingApproval.length,
        activeSos: activeSos ?? 0,
        safePoints: (safePointsData ?? []).length,
        zones: (zonesData ?? []).length,
        chain,
        groq: { configured: isGroqConfigured(env), model: getGroqModel(env) },
      },
      aiPendingAlerts: pendingApproval.map(normalizeAlertRow),
      aiBypassedAlerts: aiBypassedAlerts.map(normalizeAlertRow),
      digests: (digests ?? []).map(d => ({ ...d, signals: safeParseJson(d.signals, {}) })),
    });
  }

  // POST /api/admin/review/run
  if (path === '/api/admin/review/run' && method === 'POST') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    await runReview(env);
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'manual_review_triggered', entity: 'digest', entityId: null }));
    return Response.json({ ok: true });
  }

  // POST /api/admin/sos/:deviceId/resolve
  const sosResolveMatch = path.match(/^\/api\/admin\/sos\/([^/]+)\/resolve$/);
  if (sosResolveMatch && method === 'POST') {
    const { device, error } = await requireRole(request, env, 'responder', 'admin');
    if (error) return error;

    const targetDeviceId = sosResolveMatch[1];
    const supabase = getDb(env);
    await supabase.from('status').update({ state: 'safe', message: 'Resolved by responder', updated_at: new Date().toISOString() })
      .eq('device_id', targetDeviceId);
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'sos_resolved', entity: 'device', entityId: targetDeviceId }));
    return Response.json({ ok: true });
  }

  // POST /api/admin/zones
  if (path === '/api/admin/zones' && method === 'POST') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      name: z.string().min(1).max(100),
      name_i18n: z.record(z.string()).optional(),
      nameI18n: z.record(z.string()).optional(),
      centerLat: z.number(),
      centerLon: z.number(),
      radiusM: z.number().int().positive(),
      hazards: z.array(z.string()),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid zone.'), { status: 400 });

    const supabase = getDb(env);
    const id = nanoid();
    const i18n = parsed.data.name_i18n ?? parsed.data.nameI18n ?? { en: parsed.data.name, ne: parsed.data.name };
    await supabase.from('zones').insert({
      id, name: parsed.data.name, name_i18n: JSON.stringify(i18n),
      center_lat: parsed.data.centerLat, center_lon: parsed.data.centerLon,
      radius_m: parsed.data.radiusM, hazards: JSON.stringify(parsed.data.hazards),
    });
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'zone_created', entity: 'zone', entityId: id }));
    return Response.json({ id }, { status: 201 });
  }

  // DELETE /api/admin/zones/:id
  const zoneDeleteMatch = path.match(/^\/api\/admin\/zones\/([^/]+)$/);
  if (zoneDeleteMatch && method === 'DELETE') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    await supabase.from('zones').update({ active: 0 }).eq('id', zoneDeleteMatch[1]);
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'zone_deactivated', entity: 'zone', entityId: zoneDeleteMatch[1] }));
    return Response.json({ ok: true });
  }

  // POST /api/admin/safe-points
  if (path === '/api/admin/safe-points' && method === 'POST') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      zoneId: z.string().optional(),
      kind: z.enum(['hospital', 'evacuation', 'shelter', 'water', 'high_ground', 'school', 'temple', 'open_field', 'other']),
      name: z.string().min(1).max(100),
      name_i18n: z.record(z.string()).optional(),
      nameI18n: z.record(z.string()).optional(),
      lat: z.number(),
      lon: z.number(),
      capacity: z.number().int().positive().optional(),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid safe point.'), { status: 400 });

    const supabase = getDb(env);
    const id = nanoid();
    const i18n = parsed.data.name_i18n ?? parsed.data.nameI18n ?? { en: parsed.data.name, ne: parsed.data.name };
    await supabase.from('safe_points').insert({
      id, zone_id: parsed.data.zoneId ?? null, kind: parsed.data.kind, name: parsed.data.name,
      name_i18n: JSON.stringify(i18n), lat: parsed.data.lat, lon: parsed.data.lon,
      capacity: parsed.data.capacity ?? null, verified_by: device.id,
      verified_at: new Date().toISOString(),
    });
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'safe_point_created', entity: 'safe_point', entityId: id }));
    return Response.json({ id }, { status: 201 });
  }

  // DELETE /api/admin/safe-points/:id
  const spDeleteMatch = path.match(/^\/api\/admin\/safe-points\/([^/]+)$/);
  if (spDeleteMatch && method === 'DELETE') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    await supabase.from('safe_points').update({ active: 0 }).eq('id', spDeleteMatch[1]);
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'safe_point_removed', entity: 'safe_point', entityId: spDeleteMatch[1] }));
    return Response.json({ ok: true });
  }

  // POST /api/admin/routes
  if (path === '/api/admin/routes' && method === 'POST') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      zoneId: z.string().optional(),
      safePointId: z.string().optional(),
      fromLat: z.number().optional(),
      fromLon: z.number().optional(),
      line: z.array(z.tuple([z.number(), z.number()])),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid route.'), { status: 400 });

    const supabase = getDb(env);
    const id = nanoid();
    await supabase.from('routes').insert({
      id, zone_id: parsed.data.zoneId ?? null, safe_point_id: parsed.data.safePointId ?? null,
      from_lat: parsed.data.fromLat ?? null, from_lon: parsed.data.fromLon ?? null,
      line: JSON.stringify(parsed.data.line),
      verified_by: device.id, verified_at: new Date().toISOString(),
    });
    return Response.json({ id }, { status: 201 });
  }

  // DELETE /api/admin/routes/:id
  const routeDeleteMatch = path.match(/^\/api\/admin\/routes\/([^/]+)$/);
  if (routeDeleteMatch && method === 'DELETE') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    await supabase.from('routes').delete().eq('id', routeDeleteMatch[1]);
    return Response.json({ ok: true });
  }

  // GET /api/admin/audit
  if (path === '/api/admin/audit' && method === 'GET') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '100'), 500);
    const { data: rows } = await supabase.from('audit_log')
      .select('*').order('id', { ascending: false }).limit(limit);
    const chain = await verifyAuditChain(supabase);
    return Response.json({ audit: rows ?? [], chain });
  }

  // GET /api/admin/config
  if (path === '/api/admin/config' && method === 'GET') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    const { data: rows } = await supabase.from('config').select('key, value').order('key');
    return Response.json({ config: rows ?? [] });
  }

  // PUT /api/admin/config/:key
  const configKeyMatch = path.match(/^\/api\/admin\/config\/([^/]+)$/);
  if (configKeyMatch && method === 'PUT') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({ value: z.any() });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid value.'), { status: 400 });

    const supabase = getDb(env);
    const configKey = configKeyMatch[1];
    const val = typeof parsed.data.value === 'string' ? parsed.data.value : JSON.stringify(parsed.data.value);
    await supabase.from('config').upsert({ key: configKey, value: val }, { onConflict: 'key' });
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'config_updated', entity: 'config', entityId: configKey, details: { value: val } }));
    return Response.json({ ok: true });
  }

  // GET /api/admin/devices
  if (path === '/api/admin/devices' && method === 'GET') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    const { data: devices } = await supabase.from('devices')
      .select('id, name, role, lang, cell_lat, cell_lon, trust, confirmed, rejected, perm_notify, created_at, last_seen')
      .order('created_at', { ascending: false }).limit(200);
    return Response.json({ devices: devices ?? [] });
  }

  // PUT /api/admin/users/:deviceId/role
  const userRoleMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/role$/);
  if (userRoleMatch && method === 'PUT') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({ role: z.enum(['citizen', 'verifier', 'responder', 'admin']) });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid role.'), { status: 400 });

    const targetDeviceId = userRoleMatch[1];
    const supabase = getDb(env);
    await supabase.from('devices').update({ role: parsed.data.role }).eq('id', targetDeviceId);
    ctx.waitUntil(writeAudit(supabase, { actor: device.id, role: device.role, action: 'user_role_changed', entity: 'device', entityId: targetDeviceId, details: { newRole: parsed.data.role } }));
    return Response.json({ ok: true });
  }

  // GET /api/admin/templates
  if (path === '/api/admin/templates' && method === 'GET') {
    const { device, error } = await requireRole(request, env, 'admin');
    if (error) return error;

    const supabase = getDb(env);
    const { data: templates } = await supabase.from('templates').select('*').order('key');
    return Response.json({ templates: templates ?? [] });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
