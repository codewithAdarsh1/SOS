// do/ackWatcher.js — Durable Object: alert acknowledgement watcher using DO alarms.
// Replaces the Node `setTimeout`-based watchedAlerts Set with persistent DO storage + alarms.
import { getDb } from '../db.js';
import { buildAlertPayload, sendPush } from '../webpush.js';
import { sendToDevices } from '../sse.js';

const STAGES_MS = [60_000, 180_000, 300_000]; // 1min, 3min, 5min

export class AckWatcher {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);

    // POST /watch { alertId } — start watching a new alert
    if (url.pathname === '/watch' && request.method === 'POST') {
      const { alertId } = await request.json();
      const key = `alert:${alertId}`;

      if (await this.ctx.storage.get(key)) {
        return Response.json({ ok: true, already: true });
      }

      const now = Date.now();
      await this.ctx.storage.put(key, {
        alertId,
        stageTimestamps: STAGES_MS.map(d => now + d),
        stagesDone: 0,
      });

      // Set the alarm to fire at the first stage if not already earlier
      const existing = await this.ctx.storage.getAlarm();
      const firstStage = now + STAGES_MS[0];
      if (!existing || existing > firstStage) {
        await this.ctx.storage.setAlarm(firstStage);
      }

      return Response.json({ ok: true });
    }

    return new Response('not found', { status: 404 });
  }

  async alarm() {
    const all = await this.ctx.storage.list({ prefix: 'alert:' });
    const now = Date.now();
    let nextAt = Infinity;

    for (const [key, state] of all) {
      const { alertId, stageTimestamps, stagesDone } = state;

      if (stagesDone >= stageTimestamps.length) {
        await this.ctx.storage.delete(key);
        continue;
      }

      const stageAt = stageTimestamps[stagesDone];

      if (now < stageAt - 2000) {
        // Not yet — wait
        nextAt = Math.min(nextAt, stageAt);
        continue;
      }

      // Run this stage
      await this._runStage(alertId, stagesDone + 1).catch(e =>
        console.error('[ackWatcher] stage error', e),
      );

      state.stagesDone++;
      if (state.stagesDone >= stageTimestamps.length) {
        await this.ctx.storage.delete(key);
      } else {
        await this.ctx.storage.put(key, state);
        nextAt = Math.min(nextAt, stageTimestamps[state.stagesDone]);
      }
    }

    if (isFinite(nextAt)) {
      await this.ctx.storage.setAlarm(nextAt);
    }
  }

  async _runStage(alertId, stage) {
    const env = this.env;
    const supabase = getDb(env);

    const { data: alert } = await supabase.from('alerts').select('*').eq('id', alertId).single();
    if (!alert || ['cancelled', 'expired'].includes(alert.status)) return;

    const [{ data: deliveries }, { data: acked }] = await Promise.all([
      supabase.from('deliveries').select('device_id').eq('alert_id', alertId),
      supabase.from('acks').select('device_id').eq('alert_id', alertId).in('action', ['safe', 'need_help']),
    ]);

    const ackedSet = new Set((acked ?? []).map(a => a.device_id));
    const unackedIds = (deliveries ?? []).map(d => d.device_id).filter(id => !ackedSet.has(id));
    if (unackedIds.length === 0) return;

    const { data: pending } = await supabase.from('devices').select('*').in('id', unackedIds);

    // Stage 3+: broadcast unacknowledged clusters to Responders
    if (stage >= 3) {
      const clusters = {};
      for (const d of pending ?? []) {
        if (!d.cell_lat) continue;
        const k = `${Math.round(d.cell_lat * 10) / 10},${Math.round(d.cell_lon * 10) / 10}`;
        clusters[k] = (clusters[k] ?? 0) + 1;
      }
      const { data: responders } = await supabase.from('devices').select('id').in('role', ['responder', 'admin']);
      await sendToDevices(env, (responders ?? []).map(d => d.id), 'unacknowledged', {
        alertId,
        total: unackedIds.length,
        clusters: Object.entries(clusters).map(([k, count]) => {
          const [lat, lon] = k.split(',').map(Number);
          return { lat, lon, count };
        }),
      });
    }

    // Re-push to unacked devices
    const payload = { ...buildAlertPayload(alert), n: stage };
    for (const d of pending ?? []) {
      if (d.push_sub) await sendPush(d.push_sub, payload, env).catch(() => {});
    }
  }
}

/** Call from route handlers after dispatching an alert. */
export async function watchAlert(alertId, env) {
  const stub = env.ACK_WATCHER.get(env.ACK_WATCHER.idFromName('global'));
  await stub.fetch('https://do/watch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ alertId }),
  }).catch(() => {});
}
