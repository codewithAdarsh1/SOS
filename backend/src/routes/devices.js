// routes/devices.js — Device registration and management — Workers-compatible
import { z } from 'zod';
import { getDb, getConfig } from '../db.js';
import { hashToken, requireDevice, requireRole, resolveTeamCode, checkRole, err } from '../auth.js';
import { writeAudit } from '../core/audit.js';

function nanoid(n = 21) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = new Uint8Array(n);
  crypto.getRandomValues(bytes);
  return Array.from(bytes).map(b => chars[b % chars.length]).join('');
}

export async function handleDevices(request, env, _ctx, url) {
  const seg = url.pathname.split('/').filter(Boolean); // ['api', 'devices', ...]
  const sub = seg[2]; // 'register' | 'role' | 'cell' | 'me'
  const method = request.method;

  // POST /api/devices/register — no auth required
  if (method === 'POST' && sub === 'register') {
    const schema = z.object({ name: z.string().max(80).optional(), lang: z.string().length(2).optional().default('ne') });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid input.'), { status: 400 });
    const supabase = getDb(env);
    const id = nanoid();
    const token = nanoid(32);
    const tokenHash = await hashToken(token);
    const { error } = await supabase.from('devices').insert({ id, token_hash: tokenHash, name: parsed.data.name ?? null, lang: parsed.data.lang, role: 'citizen' });
    if (error) return Response.json(err('server.error', 'Could not register device.'), { status: 500 });
    await writeAudit(supabase, { actor: id, role: 'citizen', action: 'device_registered', entity: 'device', entityId: id });
    return Response.json({ deviceId: id, token }, { status: 201 });
  }

  // POST /api/devices/role — upgrade role with team code
  if (method === 'POST' && sub === 'role') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const schema = z.object({ code: z.string() });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Code is required.'), { status: 400 });
    const role = resolveTeamCode(parsed.data.code, env);
    if (!role) return Response.json(err('auth.invalid_code', 'Invalid team code.'), { status: 403 });
    const supabase = getDb(env);
    await supabase.from('devices').update({ role }).eq('id', device.id);
    await writeAudit(supabase, { actor: device.id, role: device.role, action: 'role_changed', entity: 'device', entityId: device.id, details: { newRole: role } });
    return Response.json({ role });
  }

  // PUT /api/devices/cell
  if (method === 'PUT' && sub === 'cell') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const schema = z.object({ lat: z.number().min(-90).max(90), lon: z.number().min(-180).max(180), lang: z.string().length(2).optional() });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid cell.'), { status: 400 });
    const { lat, lon, lang } = parsed.data;
    const supabase = getDb(env);
    const update = { cell_lat: lat, cell_lon: lon, cell_at: new Date().toISOString() };
    if (lang) update.lang = lang;
    await supabase.from('devices').update(update).eq('id', device.id);
    return Response.json({ ok: true });
  }

  // GET /api/devices/me
  if (method === 'GET' && sub === 'me') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { data } = await supabase.from('devices').select('id, name, role, lang, cell_lat, cell_lon, trust, perm_notify, audio_unlocked, created_at').eq('id', device.id).single();
    return Response.json({ device: data });
  }

  // PATCH /api/devices/me
  if (method === 'PATCH' && sub === 'me') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const schema = z.object({ name: z.string().max(80).optional(), lang: z.string().length(2).optional(), permNotify: z.boolean().optional(), audioUnlocked: z.boolean().optional() });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid input.'), { status: 400 });
    const update = {};
    if (parsed.data.name !== undefined) update.name = parsed.data.name;
    if (parsed.data.lang !== undefined) update.lang = parsed.data.lang;
    if (parsed.data.permNotify !== undefined) update.perm_notify = parsed.data.permNotify ? 1 : 0;
    if (parsed.data.audioUnlocked !== undefined) update.audio_unlocked = parsed.data.audioUnlocked ? 1 : 0;
    const supabase = getDb(env);
    await supabase.from('devices').update(update).eq('id', device.id);
    return Response.json({ ok: true });
  }

  // DELETE /api/devices/me — GDPR erasure
  if (method === 'DELETE' && sub === 'me') {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    const { id } = device;
    const newHash = await hashToken(nanoid(32));
    await supabase.from('devices').update({ name: null, push_sub: null, cell_lat: null, cell_lon: null, token_hash: newHash }).eq('id', id);
    await writeAudit(supabase, { actor: id, role: device.role, action: 'device_deleted', entity: 'device', entityId: id });
    return Response.json({ ok: true });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
