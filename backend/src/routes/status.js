// routes/status.js — User status, clean SOS dispatch (family + responders only, NO public alert spam), door logs
import { z } from 'zod';
import { getDb } from '../db.js';
import { requireDevice, requireStaff, err } from '../auth.js';
import { broadcastFamilyStatus, sendToDevices } from '../sse.js';
import { sendPush } from '../webpush.js';
import { writeAudit } from '../core/audit.js';
import { fetchNominatimArea, fetchOsmSafePlaces } from './geo.js';
import { haversineMetres, isInAudience } from '../core/scoring.js';
import { encodeStatusMeta, parseStatusMeta } from '../core/statusMeta.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return Array.from(buf).map(b => chars[b % chars.length]).join('');
}

export async function handleStatus(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method;

  // GET /api/status
  if (path === '/api/status' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const { data } = await supabase.from('status')
      .select('*')
      .eq('device_id', device.id)
      .gt('expires_at', new Date().toISOString())
      .maybeSingle();
    if (!data) return Response.json({ status: { device_id: device.id, state: 'unknown' } });
    const meta = parseStatusMeta(data.message);
    return Response.json({ status: { ...data, message: meta.text, dangerKind: meta.kind, notifyTarget: meta.notifyTarget } });
  }

  // PUT /api/status
  if (path === '/api/status' && method === 'PUT') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      state: z.enum(['safe', 'unknown', 'need_help', 'evacuating']),
      message: z.string().max(200).optional(),
      lat: z.number().optional(),
      lon: z.number().optional(),
      precise: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid status.'), { status: 400 });

    const { state, message, lat, lon, precise } = parsed.data;
    const supabase = getDb(env);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

    const { error: upErr } = await supabase.from('status').upsert({
      device_id: device.id,
      state,
      message: message ?? null,
      lat: lat ?? device.cell_lat ?? null,
      lon: lon ?? device.cell_lon ?? null,
      precise: precise ? 1 : 0,
      updated_at: nowIso,
      expires_at: expiresAt,
    }, { onConflict: 'device_id' });
    if (upErr) return Response.json(err('server.error', 'Could not persist status update.'), { status: 500 });

    // Fire-and-forget: notify family circles and staff
    ctx.waitUntil((async () => {
      const { data: memberships } = await supabase.from('family_members')
        .select('circle_id').eq('device_id', device.id).eq('status', 'active');

      const stLat = lat ?? device.cell_lat ?? null;
      const stLon = lon ?? device.cell_lon ?? null;

      if (memberships?.length > 0) {
        const circleIds = memberships.map(m => m.circle_id);
        const { data: familyDevices } = await supabase.from('family_members')
          .select('device_id').in('circle_id', circleIds).eq('status', 'active').neq('device_id', device.id);

        const deviceIds = [...new Set((familyDevices ?? []).map(d => d.device_id))];
        if (deviceIds.length > 0) {
          await broadcastFamilyStatus(env, deviceIds, {
            deviceId: device.id,
            name: device.name ?? 'Family member',
            state,
            message: message ?? null,
            lat: stLat,
            lon: stLon,
            updatedAt: nowIso,
          });
        }
      }

      if (state === 'safe') {
        const { data: staff } = await supabase.from('devices').select('id').in('role', ['responder', 'admin']);
        const staffIds = (staff ?? []).map(s => s.id);
        if (staffIds.length > 0) {
          await sendToDevices(env, staffIds, 'sos_resolved', { deviceId: device.id, updatedAt: nowIso });
        }
      }
    })());

    return Response.json({ ok: true, state, updatedAt: nowIso });
  }

  // POST /api/sos
  if (path === '/api/sos' && method === 'POST') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      lat: z.number().optional(),
      lon: z.number().optional(),
      message: z.string().max(200).optional(),
      kind: z.enum(['disaster_sos', 'personal_danger']).optional().default('disaster_sos'),
      notifyTarget: z.enum(['family', 'police', 'family_and_police']).optional().default('family_and_police'),
      silent: z.boolean().optional().default(false),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid SOS.'), { status: 400 });

    const { lat, lon, message, kind, notifyTarget, silent } = parsed.data;
    const supabase = getDb(env);
    const nowIso = new Date().toISOString();
    const sosLat = lat ?? device.cell_lat ?? 27.7172;
    const sosLon = lon ?? device.cell_lon ?? 85.3240;
    const cleanMsg = message?.trim() || (kind === 'personal_danger' ? 'Personal danger alert' : 'SOS help requested');
    const storedMsg = encodeStatusMeta({ kind, notifyTarget, text: cleanMsg });

    const { error: sosErr } = await supabase.from('status').upsert({
      device_id: device.id,
      state: 'need_help',
      message: storedMsg,
      lat: sosLat,
      lon: sosLon,
      precise: lat ? 1 : 0,
      updated_at: nowIso,
      expires_at: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString(),
    }, { onConflict: 'device_id' });
    if (sosErr) return Response.json(err('server.error', 'Could not record SOS.'), { status: 500 });

    // Enrich SOS in background
    ctx.waitUntil((async () => {
      const [areaRes, osmRes, dbSafeRes, activeAlertsRes] = await Promise.allSettled([
        fetchNominatimArea(sosLat, sosLon),
        fetchOsmSafePlaces(sosLat, sosLon),
        supabase.from('safe_points').select('*').eq('active', 1),
        supabase.from('alerts').select('id, tier, hazard, center_lat, center_lon, radius_m').in('status', ['active', 'queued', 'dispatching']).gt('expires_at', nowIso),
      ]);

      const area = areaRes.status === 'fulfilled' ? areaRes.value : null;
      const osmPlaces = osmRes.status === 'fulfilled' ? (osmRes.value ?? []) : [];
      const dbPlaces = (dbSafeRes.status === 'fulfilled' ? (dbSafeRes.value?.data ?? []) : [])
        .map(sp => ({ ...sp, dist: haversineMetres(sosLat, sosLon, sp.lat, sp.lon) }))
        .filter(sp => sp.dist <= 35000);
      const allSafe = [...dbPlaces, ...osmPlaces].sort((a, b) => (a.dist ?? 9e9) - (b.dist ?? 9e9));
      const nearestSafe = allSafe[0]
        ? { name: allSafe[0].name, kind: allSafe[0].kind, lat: allSafe[0].lat, lon: allSafe[0].lon, distM: Math.round(allSafe[0].dist ?? 0) }
        : null;
      const activeAlertsNearby = (activeAlertsRes.status === 'fulfilled' ? (activeAlertsRes.value?.data ?? []) : [])
        .filter(a => isInAudience({ cell_lat: sosLat, cell_lon: sosLon }, a))
        .map(a => ({ id: a.id, tier: a.tier, hazard: a.hazard }));

      const richSosPayload = {
        deviceId: device.id,
        name: device.name ?? 'Family member',
        state: 'need_help',
        dangerKind: kind,
        notifyTarget,
        silent,
        lat: sosLat,
        lon: sosLon,
        precise: Boolean(lat),
        message: cleanMsg,
        areaName: area?.name || `${sosLat.toFixed(4)}, ${sosLon.toFixed(4)}`,
        nearestSafe,
        activeAlertsNearby,
        updatedAt: nowIso,
      };

      // 1. Notify family (if selected)
      let familyIds = [];
      if (notifyTarget === 'family' || notifyTarget === 'family_and_police') {
        const { data: memberships } = await supabase.from('family_members')
          .select('circle_id').eq('device_id', device.id).eq('status', 'active');

        if (memberships?.length > 0) {
          const { data: fam } = await supabase.from('family_members')
            .select('device_id').in('circle_id', memberships.map(m => m.circle_id)).eq('status', 'active').neq('device_id', device.id);
          familyIds = [...new Set((fam ?? []).map(f => f.device_id))];
          if (familyIds.length > 0) {
            await broadcastFamilyStatus(env, familyIds, richSosPayload);
          }
        }
      }

      // 2. Notify police/responders (if selected)
      let staffIds = [];
      if (notifyTarget === 'police' || notifyTarget === 'family_and_police') {
        const { data: staff } = await supabase.from('devices')
          .select('id, push_sub')
          .in('role', ['responder', 'admin'])
          .neq('id', device.id);

        staffIds = (staff ?? []).map(s => s.id);
        if (staffIds.length > 0) {
          await sendToDevices(env, staffIds, 'sos_alert', richSosPayload);
        }
      }

      // Push notifications to all selected targets
      const targetIds = [...new Set([...familyIds, ...staffIds])];
      if (targetIds.length > 0) {
        const { data: pushTargets } = await supabase.from('devices')
          .select('id, push_sub').in('id', targetIds).not('push_sub', 'is', null);
        const safeLine = nearestSafe ? ` · Nearest shelter: ${nearestSafe.name}` : '';
        const titlePrefix = kind === 'personal_danger' ? 'PERSONAL DANGER' : 'SOS';
        await Promise.allSettled(
          (pushTargets ?? []).map(target =>
            sendPush(target.push_sub, {
              tier: 'emergency',
              kind: 'sos',
              title: `${titlePrefix}: ${richSosPayload.name} in ${richSosPayload.areaName}`,
              body: `Location ${sosLat.toFixed(4)}, ${sosLon.toFixed(4)} (${cleanMsg})${safeLine}`,
              url: `/map?focusLat=${sosLat}&focusLon=${sosLon}&focusName=${encodeURIComponent(richSosPayload.name)}`,
            }, env).catch(() => {})
          )
        );
      }

      await writeAudit(supabase, {
        actor: device.id, role: device.role,
        action: kind === 'personal_danger' ? 'personal_danger_activated' : 'sos_activated',
        entity: 'device', entityId: device.id,
        details: { kind, notifyTarget, lat: sosLat, lon: sosLon, notifiedFamily: familyIds.length, notifiedStaff: staffIds.length },
      });
    })());

    return Response.json({ ok: true, kind, notifyTarget });
  }

  // GET /api/sos
  if (path === '/api/sos' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const isStaff = ['verifier', 'responder', 'admin'].includes(device.role);
    const nowIso = new Date().toISOString();

    let statusRows = [];
    if (isStaff) {
      const { data } = await supabase.from('status')
        .select('device_id, state, message, lat, lon, updated_at')
        .eq('state', 'need_help')
        .gt('expires_at', nowIso)
        .order('updated_at', { ascending: false });
      statusRows = (data ?? []).filter(s => parseStatusMeta(s.message).notifyTarget !== 'family');
    } else {
      const { data: memberships } = await supabase.from('family_members')
        .select('circle_id').eq('device_id', device.id).eq('status', 'active');
      if (!memberships?.length) return Response.json({ sos: [] });

      const { data: familyDevices } = await supabase.from('family_members')
        .select('device_id').in('circle_id', memberships.map(m => m.circle_id)).eq('status', 'active').neq('device_id', device.id);
      const deviceIds = [...new Set((familyDevices ?? []).map(d => d.device_id))];
      if (!deviceIds.length) return Response.json({ sos: [] });

      const { data } = await supabase.from('status')
        .select('device_id, state, message, lat, lon, updated_at')
        .in('device_id', deviceIds)
        .eq('state', 'need_help')
        .gt('expires_at', nowIso);
      statusRows = (data ?? []).filter(s => parseStatusMeta(s.message).notifyTarget !== 'police');
    }

    if (statusRows.length === 0) return Response.json({ sos: [] });

    const devIds = statusRows.map(s => s.device_id);
    const { data: devices } = await supabase.from('devices')
      .select('id, name, cell_lat, cell_lon').in('id', devIds);
    const devMap = new Map((devices ?? []).map(d => [d.id, d]));

    const enriched = statusRows.map(s => {
      const d = devMap.get(s.device_id);
      const meta = parseStatusMeta(s.message);
      return {
        ...s,
        message: meta.text,
        dangerKind: meta.kind,
        notifyTarget: meta.notifyTarget,
        name: d?.name ?? 'Community member',
        lat: s.lat ?? d?.cell_lat ?? 27.7172,
        lon: s.lon ?? d?.cell_lon ?? 85.3240,
      };
    });

    return Response.json({ sos: enriched });
  }

  // GET /api/door-logs
  if (path === '/api/door-logs' && method === 'GET') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const { data } = await supabase.from('door_logs').select('*').order('created_at', { ascending: false }).limit(100);
    return Response.json({ logs: data ?? [] });
  }

  // POST /api/door-logs
  if (path === '/api/door-logs' && method === 'POST') {
    const { device, error } = await requireStaff(request, env);
    if (error) return error;

    const body = await request.json().catch(() => ({}));
    const schema = z.object({
      alertId: z.string(),
      lat: z.number(),
      lon: z.number(),
      state: z.enum(['warned', 'checked', 'not_home', 'no_answer', 'refused', 'needs_help', 'evacuated']),
      note: z.string().max(300).optional(),
    });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid door log.'), { status: 400 });

    const { alertId, lat, lon, state, note } = parsed.data;
    const supabase = getDb(env);

    await supabase.from('door_logs').insert({
      id: nanoid(), device_id: device.id, alert_id: alertId,
      lat, lon, state, note: note ?? null,
    });

    ctx.waitUntil(writeAudit(supabase, {
      actor: device.id, role: device.role,
      action: 'door_logged', entity: 'door_log', entityId: alertId, details: { state },
    }));

    return Response.json({ ok: true });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
