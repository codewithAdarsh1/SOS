// routes/alerts.js — Alerts CRUD — Workers-compatible
import { z } from 'zod';
import { getDb, getConfig } from '../db.js';
import { requireDevice, requireStaff, err, checkRole } from '../auth.js';
import { selectAudience } from '../core/audience.js';
import { alertExpiresAt, checkEmergencyApprovals } from '../core/stateMachine.js';
import { dispatchAlert } from '../webpush.js';
import { broadcastAlert, sendToDevices } from '../sse.js';
import { writeAudit } from '../core/audit.js';
import { isInAudience, haversineMetres } from '../core/scoring.js';
import { watchAlert } from '../do/ackWatcher.js';
import { HAZARD_RADIUS_PROFILES, clampHazardRadius } from '../core/hazards.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => chars[b % chars.length]).join('');
}

export async function handleAlerts(request, env, ctx, url) {
  const seg = url.pathname.split('/').filter(Boolean); // ['api','alerts', ...]
  const sub = seg[2];  // 'active' | 'pending' | 'history' | 'hazard-profiles' | ':id' | undefined
  const action = seg[3]; // 'ack' | 'approve' | 'cancel' | 'unacknowledged'
  const method = request.method;
  const isStaff = (device) => ['verifier', 'responder', 'admin'].includes(device.role);

  // GET /api/alerts/hazard-profiles
  if (method === 'GET' && sub === 'hazard-profiles') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    return Response.json({ profiles: HAZARD_RADIUS_PROFILES });
  }

  // GET /api/alerts/active
  if (method === 'GET' && sub === 'active') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data: alerts } = await supabase.from('alerts')
      .select('*').in('status', ['queued', 'dispatching', 'active']).neq('template_key', 'any.cancelled.v1')
      .gt('expires_at', new Date().toISOString()).order('issued_at', { ascending: false });

    const devLat = parseFloat(url.searchParams.get('lat')) || device.cell_lat;
    const devLon = parseFloat(url.searchParams.get('lon')) || device.cell_lon;
    const relevant = (alerts ?? []).filter(a => {
      if (isStaff(device) && url.searchParams.get('scope') === 'all') return true;
      if (devLat && devLon) return isInAudience({ cell_lat: devLat, cell_lon: devLon }, a);
      return isStaff(device);
    });

    if (isStaff(device) && relevant.length > 0) {
      const alertIds = relevant.map(a => a.id);
      const { data: acks } = await supabase.from('acks').select('alert_id, action').in('alert_id', alertIds);
      const ackMap = new Map();
      for (const ack of acks ?? []) {
        const counts = ackMap.get(ack.alert_id) ?? { safe: 0, need_help: 0, received: 0 };
        if (ack.action === 'safe') counts.safe++;
        else if (ack.action === 'need_help') counts.need_help++;
        else if (ack.action === 'received') counts.received++;
        ackMap.set(ack.alert_id, counts);
      }
      return Response.json({ alerts: relevant.map(a => ({ ...a, ackStats: ackMap.get(a.id) ?? { safe: 0, need_help: 0, received: 0 } })) });
    }
    return Response.json({ alerts: relevant });
  }

  // GET /api/alerts/pending
  if (method === 'GET' && sub === 'pending') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data: alerts } = await supabase.from('alerts').select('*').eq('status', 'pending_approval').gt('expires_at', new Date().toISOString()).order('issued_at', { ascending: false });
    return Response.json({ alerts: alerts ?? [] });
  }

  // GET /api/alerts/history
  if (method === 'GET' && sub === 'history') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const limit = Math.min(parseInt(url.searchParams.get('limit') ?? '50'), 100);
    const { data: alerts } = await supabase.from('alerts').select('*').order('issued_at', { ascending: false }).limit(limit);
    return Response.json({ alerts: alerts ?? [] });
  }

  // POST /api/alerts — create
  if (method === 'POST' && !sub) {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const roleErr = checkRole(device, 'verifier', 'responder', 'admin');
    if (roleErr) return roleErr;

    const schema = z.object({
      tier: z.enum(['watch', 'warning', 'emergency']),
      hazard: z.enum(['flood', 'landslide', 'earthquake', 'fire', 'road_blocked', 'other']),
      centerLat: z.number(), centerLon: z.number(),
      radiusM: z.number().int().min(100).max(50000).optional(),
      templateKey: z.string(),
      params: z.record(z.string()).optional().default({}),
      incidentId: z.string().optional(),
      isDrill: z.boolean().optional().default(false),
      reason: z.string().optional(),
      force: z.boolean().optional().default(false),
    });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid alert.', parsed.error), { status: 400 });

    const supabase = getDb(env);
    const cfg = await getConfig(supabase);
    const { tier, hazard, centerLat, centerLon, radiusM: rawRadiusM, templateKey, params, incidentId, isDrill, reason, force } = parsed.data;
    const radiusM = force && rawRadiusM ? rawRadiusM : clampHazardRadius(hazard, rawRadiusM);

    // Anti-duplicate guard
    if (!force && !isDrill) {
      const { data: recentSame } = await supabase.from('alerts')
        .select('id, tier, center_lat, center_lon, radius_m, issued_at, expires_at')
        .eq('hazard', hazard).in('status', ['active', 'queued', 'dispatching', 'pending_approval']).gt('expires_at', new Date().toISOString());
      const overlapping = (recentSame ?? []).find(a => haversineMetres(centerLat, centerLon, a.center_lat, a.center_lon) <= Math.max(radiusM, a.radius_m));
      if (overlapping) return Response.json(err('alert.duplicate_cooldown', `An active ${overlapping.tier} alert for ${hazard} already covers this area.`, { existingAlertId: overlapping.id }), { status: 409 });
    }

    // Emergency two-person rule for verifiers
    if (tier === 'emergency' && device.role === 'verifier') {
      const id = nanoid();
      const expiresAt = alertExpiresAt(tier, cfg);
      await supabase.from('alerts').insert({ id, incident_id: incidentId ?? null, tier, hazard, template_key: templateKey, params: JSON.stringify(params), center_lat: centerLat, center_lon: centerLon, radius_m: radiusM, is_drill: isDrill ? 1 : 0, issued_by: device.id, approvals: JSON.stringify([{ device_id: device.id, role: device.role, at: new Date().toISOString() }]), reason: JSON.stringify({ reason: reason ?? '' }), expires_at: expiresAt, status: 'pending_approval' });
      await writeAudit(supabase, { actor: device.id, role: device.role, action: 'emergency_proposed', entity: 'alert', entityId: id });
      return Response.json({ id, status: 'pending_approval', message: 'Emergency needs a second approver or a Responder.' }, { status: 202 });
    }

    const id = nanoid();
    const expiresAt = alertExpiresAt(tier, cfg);
    await supabase.from('alerts').insert({ id, incident_id: incidentId ?? null, tier, hazard, template_key: templateKey, params: JSON.stringify(params), center_lat: centerLat, center_lon: centerLon, radius_m: radiusM, is_drill: isDrill ? 1 : 0, issued_by: device.id, approvals: JSON.stringify([{ device_id: device.id, role: device.role, at: new Date().toISOString() }]), reason: JSON.stringify({ reason: reason ?? '' }), expires_at: expiresAt, status: 'queued' });
    await writeAudit(supabase, { actor: device.id, role: device.role, action: 'alert_created', entity: 'alert', entityId: id, details: { tier, hazard, radiusM } });

    const { data: alert } = await supabase.from('alerts').select('*').eq('id', id).single();
    const { data: allDevices } = await supabase.from('devices').select('*').not('cell_lat', 'is', null);
    const audience = selectAudience(alert, allDevices ?? []);

    await supabase.from('alerts').update({ status: 'dispatching' }).eq('id', id);
    ctx.waitUntil(
      dispatchAlert(alert, audience, env).then(async () => {
        await supabase.from('alerts').update({ status: 'active' }).eq('id', id);
        await broadcastAlert(env, alert, audience.map(d => d.id));
        if (tier === 'emergency' || tier === 'warning') await watchAlert(id, env);
      }).catch(e => console.error('[dispatch] error', e)),
    );

    return Response.json({ id, status: 'active', audienceSize: audience.length, alert }, { status: 201 });
  }

  // POST /api/alerts/:id/ack
  if (method === 'POST' && action === 'ack') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const schema = z.object({ action: z.enum(['received', 'opened', 'safe', 'need_help']) });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid action.'), { status: 400 });
    const supabase = getDb(env);
    const { data: alert } = await supabase.from('alerts').select('id').eq('id', sub).single();
    if (!alert) return Response.json(err('alert.not_found', 'Alert not found.'), { status: 404 });
    await supabase.from('acks').upsert({ alert_id: sub, device_id: device.id, action: parsed.data.action, at: new Date().toISOString() }, { onConflict: 'alert_id,device_id,action', ignoreDuplicates: true });
    await supabase.from('deliveries').update({ status: 'received', received_at: new Date().toISOString() }).eq('alert_id', sub).eq('device_id', device.id).in('status', ['queued', 'sent']);
    return Response.json({ ok: true });
  }

  // POST /api/alerts/:id/approve
  if (method === 'POST' && action === 'approve') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const roleErr = checkRole(device, 'verifier', 'responder', 'admin');
    if (roleErr) return roleErr;
    const supabase = getDb(env);
    const { data: alert } = await supabase.from('alerts').select('*').eq('id', sub).single();
    if (!alert) return Response.json(err('alert.not_found', 'Alert not found.'), { status: 404 });
    if (alert.status !== 'pending_approval') return Response.json(err('alert.not_pending', 'Alert is not pending approval.'), { status: 400 });
    const isAiProposal = alert.auto_rule === 'ai_recommended';
    if (alert.tier !== 'emergency' && !isAiProposal) return Response.json(err('alert.not_pending_type', 'Only Emergency or AI-recommended alerts require confirmation.'), { status: 400 });
    const cfg = await getConfig(supabase);
    const approvals = JSON.parse(alert.approvals ?? '[]');
    if (approvals.some(a => a.device_id === device.id)) return Response.json(err('alert.already_approved', 'You already approved this alert.'), { status: 400 });
    const firstApproval = approvals[0];
    if (firstApproval && !isAiProposal) {
      const windowMin = cfg.emergency_two_person_window_min ?? 10;
      const ageMin = (Date.now() - new Date(firstApproval.at).getTime()) / 60000;
      if (ageMin > windowMin) return Response.json(err('alert.approval_expired', 'The approval window has expired.'), { status: 400 });
    }
    approvals.push({ device_id: device.id, role: device.role, at: new Date().toISOString() });
    const canSend = (isAiProposal && (alert.tier !== 'emergency' || device.role === 'admin' || device.role === 'responder')) || checkEmergencyApprovals(approvals, device.id) || device.role === 'responder' || device.role === 'admin';
    if (!canSend) {
      await supabase.from('alerts').update({ approvals: JSON.stringify(approvals) }).eq('id', alert.id);
      return Response.json({ status: 'pending_approval', message: 'Need one more approver.' });
    }
    await supabase.from('alerts').update({ approvals: JSON.stringify(approvals), status: 'queued' }).eq('id', alert.id);
    await writeAudit(supabase, { actor: device.id, role: device.role, action: isAiProposal ? 'ai_proposal_confirmed' : 'emergency_approved', entity: 'alert', entityId: alert.id, details: { tier: alert.tier, hazard: alert.hazard, radiusM: alert.radius_m } });
    const { data: updatedAlert } = await supabase.from('alerts').select('*').eq('id', alert.id).single();
    const { data: allDevices } = await supabase.from('devices').select('*').not('cell_lat', 'is', null);
    const audience = selectAudience(updatedAlert, allDevices ?? []);
    await supabase.from('alerts').update({ status: 'dispatching' }).eq('id', alert.id);
    ctx.waitUntil(
      dispatchAlert(updatedAlert, audience, env).then(async () => {
        await supabase.from('alerts').update({ status: 'active' }).eq('id', alert.id);
        await broadcastAlert(env, updatedAlert, audience.map(d => d.id));
        if (updatedAlert.tier === 'emergency' || updatedAlert.tier === 'warning') await watchAlert(alert.id, env);
      }).catch(e => console.error('[dispatch] error', e)),
    );
    return Response.json({ status: 'dispatching', audienceSize: audience.length });
  }

  // POST /api/alerts/:id/cancel
  if (method === 'POST' && action === 'cancel') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const roleErr = checkRole(device, 'verifier', 'responder', 'admin');
    if (roleErr) return roleErr;
    const schema = z.object({ reason: z.string().optional() });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body ?? {});
    const supabase = getDb(env);
    const { data: alert } = await supabase.from('alerts').select('*').eq('id', sub).single();
    if (!alert) return Response.json(err('alert.not_found', 'Alert not found.'), { status: 404 });
    await supabase.from('alerts').update({ status: 'cancelled' }).eq('id', alert.id);
    await writeAudit(supabase, { actor: device.id, role: device.role, action: 'alert_cancelled', entity: 'alert', entityId: alert.id, details: { reason: parsed.data?.reason } });
    const { data: allDevices } = await supabase.from('devices').select('id, cell_lat, cell_lon').not('cell_lat', 'is', null);
    const audience = selectAudience(alert, allDevices ?? []);
    ctx.waitUntil(sendToDevices(env, audience.map(d => d.id), 'alert_cancelled', { id: alert.id, reason: parsed.data?.reason ?? 'Cancelled' }));
    return Response.json({ ok: true });
  }

  // GET /api/alerts/:id/unacknowledged
  if (method === 'GET' && action === 'unacknowledged') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data: alert } = await supabase.from('alerts').select('id').eq('id', sub).single();
    if (!alert) return Response.json(err('alert.not_found', 'Alert not found.'), { status: 404 });
    const [{ data: deliveries }, { data: acked }] = await Promise.all([
      supabase.from('deliveries').select('device_id').eq('alert_id', sub).in('status', ['sent', 'received']),
      supabase.from('acks').select('device_id').eq('alert_id', sub).in('action', ['safe', 'need_help']),
    ]);
    const ackedSet = new Set((acked ?? []).map(a => a.device_id));
    const unackedIds = (deliveries ?? []).map(d => d.device_id).filter(id => !ackedSet.has(id));
    if (unackedIds.length === 0) return Response.json({ total: 0, clusters: [] });
    const { data: devices } = await supabase.from('devices').select('id, cell_lat, cell_lon').in('id', unackedIds);
    const clusters = {};
    for (const d of devices ?? []) {
      if (!d.cell_lat) continue;
      const k = `${Math.round(d.cell_lat * 10) / 10},${Math.round(d.cell_lon * 10) / 10}`;
      clusters[k] = (clusters[k] ?? 0) + 1;
    }
    return Response.json({ total: unackedIds.length, clusters: Object.entries(clusters).map(([k, count]) => { const [lat, lon] = k.split(',').map(Number); return { lat, lon, count }; }) });
  }

  // GET /api/alerts/:id
  if (method === 'GET' && sub) {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data: alert } = await supabase.from('alerts').select('*').eq('id', sub).single();
    if (!alert) return Response.json(err('alert.not_found', 'Alert not found.'), { status: 404 });
    return Response.json({ alert });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
