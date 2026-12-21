// push.js — Web Push (VAPID) — Supabase-aware version
import webpush from 'web-push';
import { getDb } from './db.js';

let _configured = false;

export function configurePush() {
  const pub = process.env.VAPID_PUBLIC;
  const priv = process.env.VAPID_PRIVATE;
  const email = process.env.VAPID_EMAIL ?? 'mailto:chetawani@example.com';
  if (!pub || !priv) {
    console.warn('[push] VAPID keys not set — push disabled. Run: npx web-push generate-vapid-keys');
    return;
  }
  webpush.setVapidDetails(email, pub, priv);
  _configured = true;
  console.log('[push] VAPID configured');
}

export function getVapidPublicKey() {
  return process.env.VAPID_PUBLIC ?? null;
}

export function buildAlertPayload(alert) {
  return {
    alertId: alert.id,
    tier: alert.tier,
    hazard: alert.hazard,
    templateKey: alert.template_key,
    isDrill: !!(alert.is_drill),
    centerLat: alert.center_lat,
    centerLon: alert.center_lon,
    radiusM: alert.radius_m,
    issuedAt: alert.issued_at,
    expiresAt: alert.expires_at,
    title: `Chetawani: ${alert.tier.toUpperCase()} — ${alert.hazard}`,
    body: alert.template_key,
  };
}

export async function sendPush(subscription, payload) {
  if (!_configured) return { ok: false, reason: 'not_configured' };
  try {
    await webpush.sendNotification(
      typeof subscription === 'string' ? JSON.parse(subscription) : subscription,
      JSON.stringify(payload),
      { TTL: 86400 }
    );
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: e.statusCode ?? e.message };
  }
}

export async function dispatchAlert(alert, audience) {
  if (!_configured || !audience.length) return 0;
  const supabase = getDb();
  const payload = buildAlertPayload(alert);
  let sent = 0;

  // Insert delivery records
  const deliveries = audience.map(d => ({
    alert_id: alert.id,
    device_id: d.id,
    channel: 'push',
    status: 'queued',
  }));
  await supabase.from('deliveries').upsert(deliveries, { onConflict: 'alert_id,device_id,channel' });

  // Send push to subscribed devices
  const pushPromises = audience
    .filter(d => d.push_sub)
    .map(async (d) => {
      const result = await sendPush(d.push_sub, payload);
      const status = result.ok ? 'sent' : 'failed';
      await supabase.from('deliveries').update({ status, sent_at: new Date().toISOString() })
        .eq('alert_id', alert.id).eq('device_id', d.id).eq('channel', 'push');
      if (result.ok) sent++;
    });

  await Promise.allSettled(pushPromises);
  return sent;
}
