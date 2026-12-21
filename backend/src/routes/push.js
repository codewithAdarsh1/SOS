// routes/push.js — Web Push subscription management — Workers-compatible
import { getDb } from '../db.js';
import { requireDevice, err } from '../auth.js';
import { getVapidPublicKey, sendPush } from '../webpush.js';
import { z } from 'zod';

export async function handlePush(request, env, ctx, url) {
  const path = url.pathname; // /api/push/key | /api/push/subscribe | /api/push/test

  // GET /api/push/key — public VAPID key
  if (request.method === 'GET' && path.endsWith('/key')) {
    const key = getVapidPublicKey(env);
    if (!key) return Response.json(err('push.not_configured', 'Push not configured.'), { status: 503 });
    return Response.json({ key });
  }

  // POST /api/push/test — verifies real end-to-end Web Push delivery & lock-screen vibration
  if (request.method === 'POST' && path.endsWith('/test')) {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    if (!device.push_sub) {
      return Response.json(err('push.not_subscribed', 'No push subscription registered for this device yet.'), { status: 400 });
    }
    const body = await request.json().catch(() => ({}));
    const delaySec = Math.min(10, Math.max(0, Number(body?.delaySec ?? 0) || 0));
    const payload = {
      tier: 'emergency',
      kind: 'test',
      title: 'Chetawani Test Alarm',
      body: 'Background push + vibration active. Alerts will wake this device even when minimized or locked.',
      url: '/',
    };
    if (delaySec > 0) {
      ctx.waitUntil((async () => {
        await new Promise(r => setTimeout(r, delaySec * 1000));
        await sendPush(device.push_sub, payload, env);
      })());
      return Response.json({ ok: true, scheduledInSec: delaySec });
    }
    const result = await sendPush(device.push_sub, payload, env);
    if (!result.ok) {
      return Response.json(err('push.delivery_failed', `Push service rejected delivery (${result.reason}).`), { status: 502 });
    }
    return Response.json({ ok: true });
  }

  // GET /api/push/key — public VAPID key
  if (request.method === 'GET' && path.endsWith('/key')) {
    const key = getVapidPublicKey(env);
    if (!key) return Response.json(err('push.not_configured', 'Push not configured.'), { status: 503 });
    return Response.json({ key });
  }

  // POST /api/push/subscribe
  if (request.method === 'POST' && path.endsWith('/subscribe')) {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const schema = z.object({ subscription: z.object({ endpoint: z.string().url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }) });
    const body = await request.json().catch(() => ({}));
    const parsed = schema.safeParse(body);
    if (!parsed.success) return Response.json(err('validation.failed', 'Invalid subscription.'), { status: 400 });
    const supabase = getDb(env);
    await supabase.from('devices').update({ push_sub: JSON.stringify(parsed.data.subscription), perm_notify: 1 }).eq('id', device.id);
    return Response.json({ ok: true });
  }

  // DELETE /api/push/subscribe
  if (request.method === 'DELETE' && path.endsWith('/subscribe')) {
    const { device, error } = await requireDevice(request, env);
    if (error) return error;
    const supabase = getDb(env);
    await supabase.from('devices').update({ push_sub: null, perm_notify: 0 }).eq('id', device.id);
    return Response.json({ ok: true });
  }

  return Response.json(err('not_found', 'Endpoint not found.'), { status: 404 });
}
