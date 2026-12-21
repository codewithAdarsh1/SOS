// jobs/ackWatcher.js — Re-alarm and unacknowledged cluster monitoring — Supabase version
import { getDb, getConfig } from '../db.js';
import { buildAlertPayload, sendPush } from '../push.js';
import { broadcastUnacknowledged } from '../sse.js';

const watchedAlerts = new Set();

export function watchAlert(alertId) {
  if (watchedAlerts.has(alertId)) return;
  watchedAlerts.add(alertId);

  const stages = [60000, 180000, 300000]; // 1, 3, 5 minutes in ms
  stages.forEach((delay, i) => {
    setTimeout(() => runStage(alertId, i + 1), delay);
  });
}

async function runStage(alertId, stage) {
  const supabase = getDb();
  const { data: alert } = await supabase.from('alerts').select('*').eq('id', alertId).single();

  if (!alert || ['cancelled', 'expired'].includes(alert.status)) {
    watchedAlerts.delete(alertId);
    return;
  }

  // Find devices with deliveries but no safe/need_help ack
  const { data: deliveries } = await supabase.from('deliveries')
    .select('device_id').eq('alert_id', alertId);
  const { data: acked } = await supabase.from('acks')
    .select('device_id').eq('alert_id', alertId).in('action', ['safe', 'need_help']);

  const ackedSet = new Set((acked ?? []).map(a => a.device_id));
  const unackedIds = (deliveries ?? []).map(d => d.device_id).filter(id => !ackedSet.has(id));

  if (unackedIds.length === 0) {
    watchedAlerts.delete(alertId);
    return;
  }

  const { data: pending } = await supabase.from('devices').select('*').in('id', unackedIds);

  if (stage >= 3) {
    // Publish unacknowledged clusters to Responders
    const clusters = {};
    for (const d of pending ?? []) {
      if (!d.cell_lat) continue;
      const key = `${Math.round(d.cell_lat * 10) / 10},${Math.round(d.cell_lon * 10) / 10}`;
      clusters[key] = (clusters[key] ?? 0) + 1;
    }
    const { data: responders } = await supabase.from('devices').select('id').in('role', ['responder', 'admin']);
    broadcastUnacknowledged((responders ?? []).map(d => d.id), {
      alertId,
      total: unackedIds.length,
      clusters: Object.entries(clusters).map(([k, count]) => {
        const [lat, lon] = k.split(',').map(Number);
        return { lat, lon, count };
      }),
    });
  }

  // Re-send push to unacked devices with push subscriptions
  const payload = buildAlertPayload(alert);
  payload.n = stage;
  for (const d of pending ?? []) {
    if (d.push_sub) {
      sendPush(d.push_sub, payload).catch(() => {});
    }
  }
}

export function startAckWatcher() {
  // This is called when alerts are dispatched; individual alerts are watched
  console.log('[ackWatcher] Ready.');
}
