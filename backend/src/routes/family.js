// routes/family.js — Family circles and QR invite protocol (Section 9) — Workers handler
import { z } from 'zod';
import { getDb, getConfig } from '../db.js';
import { requireDevice, err } from '../auth.js';
import { broadcastFamilyStatus, sendToDevices } from '../sse.js';
import { writeAudit } from '../core/audit.js';
import { fetchNominatimArea, fetchOsmSafePlaces } from './geo.js';
import { haversineMetres, isInAudience } from '../core/scoring.js';
import { parseStatusMeta } from '../core/statusMeta.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const buf = new Uint8Array(n);
  crypto.getRandomValues(buf);
  return Array.from(buf).map(b => chars[b % chars.length]).join('');
}

async function sha256(str) {
  const data = new TextEncoder().encode(str);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomCode(digits) {
  const buf = new Uint8Array(digits);
  crypto.getRandomValues(buf);
  return Array.from(buf).map(b => b % 10).join('');
}

export async function handleFamily(request, env, ctx, url) {
  const path = url.pathname;
  const method = request.method;

  // GET /api/family
  if (path === '/api/family' && method === 'GET') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const { data: myMemberships } = await supabase.from('family_members')
      .select('circle_id, status')
      .eq('device_id', device.id)
      .eq('status', 'active');

    if (!myMemberships?.length) return Response.json({ circles: [], pendingRequests: [] });

    const circleIds = myMemberships.map(m => m.circle_id);
    const [{ data: circles }, { data: allMembers }] = await Promise.all([
      supabase.from('family_circles').select('*').in('id', circleIds),
      supabase.from('family_members').select('*').in('circle_id', circleIds),
    ]);

    const deviceIds = [...new Set((allMembers ?? []).map(m => m.device_id))];
    const nowIso = new Date().toISOString();
    const [{ data: devices }, { data: statuses }, { data: activeAlerts }, { data: dbSafePoints }] = deviceIds.length > 0
      ? await Promise.all([
          supabase.from('devices').select('id, name, lang, cell_lat, cell_lon, last_seen').in('id', deviceIds),
          supabase.from('status').select('device_id, state, message, lat, lon, precise, updated_at, expires_at').in('device_id', deviceIds),
          supabase.from('alerts').select('id, tier, hazard, center_lat, center_lon, radius_m').in('status', ['active', 'queued', 'dispatching']).gt('expires_at', nowIso),
          supabase.from('safe_points').select('id, name, kind, lat, lon').eq('active', 1),
        ])
      : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }];

    const devMap = new Map((devices ?? []).map(d => [d.id, d]));
    const statusMap = new Map((statuses ?? []).map(s => [s.device_id, s]));
    const nowMs = Date.now();

    const enrichedLocations = new Map();
    await Promise.allSettled(
      deviceIds
        .filter(id => id !== device.id)
        .map(async (id) => {
          const dev = devMap.get(id);
          const st = statusMap.get(id);
          const isFresh = st && (!st.expires_at || new Date(st.expires_at).getTime() > nowMs);
          const memberState = isFresh ? st.state : 'unknown';
          const mLat = (isFresh && st?.lat != null) ? st.lat : dev?.cell_lat;
          const mLon = (isFresh && st?.lon != null) ? st.lon : dev?.cell_lon;
          if (mLat == null || mLon == null) return;

          const alertsNear = (activeAlerts ?? [])
            .filter(a => isInAudience({ cell_lat: mLat, cell_lon: mLon }, a))
            .map(a => ({ id: a.id, tier: a.tier, hazard: a.hazard }));

          const needsFull = memberState === 'need_help' || memberState === 'evacuating' || alertsNear.length > 0;
          const [area, osmSafe] = await Promise.all([
            fetchNominatimArea(mLat, mLon).catch(() => null),
            needsFull ? fetchOsmSafePlaces(mLat, mLon).catch(() => []) : Promise.resolve([]),
          ]);

          const localDb = (dbSafePoints ?? [])
            .map(sp => ({ ...sp, dist: haversineMetres(mLat, mLon, sp.lat, sp.lon) }))
            .filter(sp => sp.dist <= 35000);
          const topSafe = [...localDb, ...(osmSafe ?? [])].sort((a, b) => (a.dist ?? 9e9) - (b.dist ?? 9e9))[0];

          enrichedLocations.set(id, {
            lat: mLat,
            lon: mLon,
            preciseLocation: Boolean(isFresh && st?.precise),
            areaName: area?.name || `${Number(mLat).toFixed(4)}, ${Number(mLon).toFixed(4)}`,
            activeAlertsNearby: alertsNear,
            nearestSafe: topSafe
              ? { id: topSafe.id, name: topSafe.name, kind: topSafe.kind, lat: topSafe.lat, lon: topSafe.lon, distM: Math.round(topSafe.dist ?? 0) }
              : null,
          });
        })
    );

    const pendingRequests = [];
    const result = (circles ?? []).map(circle => {
      const circleMembers = (allMembers ?? []).filter(m => m.circle_id === circle.id);
      const activeMembers = [];
      for (const m of circleMembers) {
        const dev = devMap.get(m.device_id);
        const st = statusMap.get(m.device_id);
        const isFresh = st && (!st.expires_at || new Date(st.expires_at).getTime() > nowMs);
        if (m.status === 'pending' && m.device_id !== device.id) {
          pendingRequests.push({
            circleId: circle.id,
            circleName: circle.name,
            requesterId: m.device_id,
            requesterName: dev?.name || 'Family member',
          });
        } else if (m.status === 'active') {
          const extra = enrichedLocations.get(m.device_id) ?? {};
          const meta = parseStatusMeta(isFresh ? st.message : null);
          const hidePoliceOnly = isFresh && st.state === 'need_help' && meta.notifyTarget === 'police';
          activeMembers.push({
            ...m,
            name: dev?.name || null,
            lang: dev?.lang || 'ne',
            state: hidePoliceOnly ? 'unknown' : (isFresh ? st.state : 'unknown'),
            message: hidePoliceOnly ? null : (isFresh ? meta.text : null),
            dangerKind: hidePoliceOnly ? 'disaster_sos' : meta.kind,
            notifyTarget: hidePoliceOnly ? 'police' : meta.notifyTarget,
            status_at: hidePoliceOnly ? null : (isFresh ? st.updated_at : null),
            last_seen: dev?.last_seen ?? null,
            lat: extra.lat ?? dev?.cell_lat ?? null,
            lon: extra.lon ?? dev?.cell_lon ?? null,
            preciseLocation: extra.preciseLocation ?? false,
            areaName: extra.areaName ?? null,
            activeAlertsNearby: extra.activeAlertsNearby ?? [],
            nearestSafe: extra.nearestSafe ?? null,
          });
        }
      }
      return { ...circle, members: activeMembers };
    });

    return Response.json({ circles: result, pendingRequests });
  }

  // POST /api/family/invites
  if (path === '/api/family/invites' && method === 'POST') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;

    const supabase = getDb(env);
    const cfg = await getConfig(supabase);

    let { data: membership } = await supabase.from('family_members')
      .select('circle_id')
      .eq('device_id', device.id)
      .eq('status', 'active')
      .limit(1)
      .maybeSingle();

    let circleId;
    if (!membership) {
      circleId = nanoid();
      await supabase.from('family_circles').insert({
        id: circleId, name: `${device.name ?? 'My'} Family`, created_by: device.id,
      });
      await supabase.from('family_members').insert({
        circle_id: circleId, device_id: device.id, status: 'active', joined_at: new Date().toISOString(),
      });
    } else {
      circleId = membership.circle_id;
    }

    const token = nanoid(32);
    const digits = parseInt(cfg.code_digits ?? 6, 10) || 6;
    const code = randomCode(digits);
    const ttlMin = parseInt(cfg.qr_ttl_min ?? 10, 10) || 10;
    const expiresAt = new Date(Date.now() + ttlMin * 60 * 1000).toISOString();

    await supabase.from('family_invites').insert({
      id: nanoid(),
      circle_id: circleId,
      created_by: device.id,
      token_hash: await sha256(token),
      code_hash: await sha256(code),
      code_prefix: code.slice(0, 2),
      expires_at: expiresAt,
      max_uses: parseInt(cfg.invite_max_uses ?? 1, 10) || 1,
    });

    const baseUrl = env.APP_BASE_URL ?? url.origin;
    const link = `${baseUrl}/i/${token}`;

    return Response.json({ token, code, link, url: link, expiresAt, circleId, ttlMin }, { status: 201 });
  }

  // GET /api/family/invites/preview?token=...
  if (path === '/api/family/invites/preview' && method === 'GET') {
    const token = url.searchParams.get('token')?.trim() ?? '';
    if (!token) return Response.json(err('validation.failed', 'Token required.'), { status: 400 });

    const supabase = getDb(env);
    const { data: invite } = await supabase.from('family_invites')
      .select('*')
      .eq('token_hash', await sha256(token))
      .eq('revoked', 0)
      .maybeSingle();

    if (!invite) return Response.json(err('invite.not_found', 'Invite not found or expired.'), { status: 404 });
    if (new Date(invite.expires_at).getTime() <= Date.now()) {
      return Response.json(err('invite.expired', 'This invite has expired.'), { status: 410 });
    }
    if (invite.used_count >= invite.max_uses) {
      return Response.json(err('invite.exhausted', 'This invite has already been used.'), { status: 409 });
    }

    const [{ data: circle }, { data: creator }] = await Promise.all([
      supabase.from('family_circles').select('id, name').eq('id', invite.circle_id).maybeSingle(),
      supabase.from('devices').select('name').eq('id', invite.created_by).maybeSingle(),
    ]);

    const secondsLeft = Math.max(0, Math.round((new Date(invite.expires_at).getTime() - Date.now()) / 1000));

    return Response.json({
      circleId: invite.circle_id,
      circleName: circle?.name ?? 'Family Circle',
      creatorName: creator?.name ?? 'Family member',
      expiresAt: invite.expires_at,
      secondsLeft,
    });
  }

  // POST /api/family/invites/redeem
  if (path === '/api/family/invites/redeem' && method === 'POST') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const body = await request.json().catch(() => ({}));
    const schema = z.object({ token: z.string().min(4) });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Token required.'), { status: 400 });
    return _redeemInvite(device, env, await sha256(parsed.data.token), null, ctx);
  }

  // POST /api/family/invites/redeem-by-code
  if (path === '/api/family/invites/redeem-by-code' && method === 'POST') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const body = await request.json().catch(() => ({}));
    const schema = z.object({ code: z.string().length(6) });
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Code required.'), { status: 400 });
    return _redeemInvite(device, env, null, parsed.data.code, ctx);
  }

  // POST /api/family/members/:circle/:device/accept
  const acceptMatch = path.match(/^\/api\/family\/members\/([^/]+)\/([^/]+)\/accept$/);
  if (acceptMatch && method === 'POST') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const [, circle, targetDevice] = acceptMatch;
    const supabase = getDb(env);

    const { data: membership } = await supabase.from('family_members')
      .select('status').eq('circle_id', circle).eq('device_id', device.id).eq('status', 'active').maybeSingle();
    if (!membership) return Response.json(err('auth.forbidden', 'You are not in this circle.'), { status: 403 });

    await supabase.from('family_members').update({
      status: 'active', joined_at: new Date().toISOString(),
    }).eq('circle_id', circle).eq('device_id', targetDevice);

    ctx.waitUntil(Promise.all([
      sendToDevices(env, [targetDevice], 'join_accepted', { circleId: circle }),
      broadcastFamilyStatus(env, [targetDevice], { type: 'join_accepted', circleId: circle }),
      writeAudit(supabase, {
        actor: device.id, role: device.role,
        action: 'member_accepted', entity: 'family_member', entityId: `${circle}/${targetDevice}`,
      }),
    ]));

    return Response.json({ ok: true });
  }

  // DELETE /api/family/members/:circle/:device
  const deleteMatch = path.match(/^\/api\/family\/members\/([^/]+)\/([^/]+)$/);
  if (deleteMatch && method === 'DELETE') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const [, circle, targetDevice] = deleteMatch;
    const supabase = getDb(env);

    const { data: circ } = await supabase.from('family_circles').select('created_by').eq('id', circle).maybeSingle();
    const isSelf = targetDevice === device.id;
    const isCreator = circ?.created_by === device.id;

    if (!isSelf && !isCreator) return Response.json(err('auth.forbidden', 'Cannot remove this member.'), { status: 403 });

    await supabase.from('family_members').delete().eq('circle_id', circle).eq('device_id', targetDevice);
    ctx.waitUntil(writeAudit(supabase, {
      actor: device.id, role: device.role,
      action: 'member_removed', entity: 'family_member', entityId: `${circle}/${targetDevice}`,
    }));

    return Response.json({ ok: true });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}

async function _redeemInvite(device, env, tokenHash, code, ctx) {
  const supabase = getDb(env);

  let invite = null;
  if (tokenHash) {
    const { data } = await supabase.from('family_invites')
      .select('*').eq('token_hash', tokenHash).eq('revoked', 0).maybeSingle();
    invite = data;
  } else {
    const codeHash = await sha256(code);
    const { data } = await supabase.from('family_invites')
      .select('*').eq('code_hash', codeHash).eq('revoked', 0)
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    invite = data;
  }

  if (!invite) return Response.json(err('invite.not_found', 'Invite not found or invalid code.'), { status: 404 });
  if (new Date(invite.expires_at).getTime() <= Date.now()) {
    return Response.json(err('invite.expired', 'This invite has expired.'), { status: 410 });
  }
  if (invite.used_count >= invite.max_uses) {
    return Response.json(err('invite.exhausted', 'This invite has already been used.'), { status: 409 });
  }
  if (invite.created_by === device.id) {
    return Response.json(err('invite.self', 'Cannot add yourself.'), { status: 409 });
  }

  const { data: existing } = await supabase.from('family_members')
    .select('status').eq('circle_id', invite.circle_id).eq('device_id', device.id).maybeSingle();
  if (existing?.status === 'active') {
    return Response.json(err('invite.already_member', 'Already a member of this circle.'), { status: 409 });
  }

  await supabase.from('family_members').upsert({
    circle_id: invite.circle_id,
    device_id: device.id,
    status: 'pending',
  }, { onConflict: 'circle_id,device_id' });

  await supabase.from('family_invites').update({ used_count: invite.used_count + 1 }).eq('id', invite.id);

  const [{ data: circle }, { data: creator }] = await Promise.all([
    supabase.from('family_circles').select('name').eq('id', invite.circle_id).maybeSingle(),
    supabase.from('devices').select('name').eq('id', invite.created_by).maybeSingle(),
  ]);

  ctx.waitUntil(Promise.all([
    sendToDevices(env, [invite.created_by], 'join_request', {
      circleId: invite.circle_id,
      circleName: circle?.name ?? 'Family Circle',
      requesterId: device.id,
      requesterName: device.name ?? 'Someone',
    }),
    writeAudit(supabase, {
      actor: device.id, role: device.role,
      action: 'invite_redeemed', entity: 'family_invite', entityId: invite.id,
    }),
  ]));

  return Response.json({
    status: 'pending',
    circleId: invite.circle_id,
    circleName: circle?.name ?? 'Family Circle',
    creatorName: creator?.name ?? 'Family member',
    message: 'Request sent. Waiting for acceptance.',
  });
}
