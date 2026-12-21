// sse.js — Workers-compatible SSE broadcaster via SseBroker Durable Object.
// All functions are async and require env to reach the DO.

function broker(env) {
  return env.SSE_BROKER.get(env.SSE_BROKER.idFromName('global'));
}

/** Send an SSE event to specific device IDs. Fire-and-forget safe. */
export async function sendToDevices(env, deviceIds, event, data) {
  if (!deviceIds || deviceIds.length === 0) return;
  try {
    await broker(env).fetch('https://do/broadcast', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deviceIds, event, data }),
    });
  } catch {}
}

export function broadcastAlert(env, alert, audienceDeviceIds) {
  return sendToDevices(env, audienceDeviceIds, 'alert', alert);
}

export function broadcastFamilyStatus(env, circleDeviceIds, status) {
  return sendToDevices(env, circleDeviceIds, 'family_status', status);
}

export function broadcastQueueUpdate(env, allStaffIds, item) {
  return sendToDevices(env, allStaffIds, 'queue_update', item);
}

export function broadcastUnacknowledged(env, responderIds, clusters) {
  return sendToDevices(env, responderIds, 'unacknowledged', clusters);
}

/** Count of open SSE connections across the global broker DO. */
export async function connectedCount(env) {
  try {
    const r = await broker(env).fetch('https://do/ping');
    const j = await r.json();
    return j.connected ?? 0;
  } catch { return 0; }
}
