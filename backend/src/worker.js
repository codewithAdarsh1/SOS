// worker.js — Cloudflare Workers entrypoint for Chetawani (चेतावनी) Nepal Community Alert PWA
// Serves static frontend (SPA) + all /api/* routes + SSE stream + invite redirect + scheduled cron
//
// Exports: default fetch+scheduled handler, SseBroker DO, AckWatcher DO

export { SseBroker } from './do/sseBroker.js';
export { AckWatcher } from './do/ackWatcher.js';

import { handleTiles } from './routes/tiles.js';
import { handleGeo } from './routes/geo.js';
import { handleAi } from './routes/ai.js';
import { handleDevices } from './routes/devices.js';
import { handlePush } from './routes/push.js';
import { handleAlerts } from './routes/alerts.js';
import { handleReports } from './routes/reports.js';
import { handleFamily } from './routes/family.js';
import { handleStatus } from './routes/status.js';
import { handleZones } from './routes/zones.js';
import { requireDevice } from './auth.js';
import { getDb } from './db.js';
import { isInAudience } from './core/scoring.js';
import { runReview } from './jobs/review.js';

// ── CORS headers added to all /api/* responses ─────────────────────────────────
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type,Authorization',
};

function withCors(response) {
  const r = new Response(response.body, response);
  for (const [k, v] of Object.entries(CORS_HEADERS)) r.headers.set(k, v);
  return r;
}

// ── Main fetch handler ─────────────────────────────────────────────────────────
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const { pathname: path } = url;

    // CORS preflight — respond immediately for all routes
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    // /i/:token — QR invite deep-link redirect (must be before /api check)
    if (path.startsWith('/i/')) {
      const token = path.slice(3);
      return Response.redirect(`${url.origin}/add-family?invite=${encodeURIComponent(token)}`, 302);
    }

    // /api/* — API routing
    if (path.startsWith('/api/')) {
      let response;

      try {
        // SSE stream — special: bridges Worker ↔ SseBroker DO via WebSocket
        if (path === '/api/stream') {
          response = await handleStream(request, env, ctx, url);
        }

        // Map tiles proxy
        else if (path.startsWith('/api/tiles/')) {
          response = await handleTiles(request, env, ctx, url);
        }

        // Geo context, search, routing
        else if (path.startsWith('/api/geo/')) {
          response = await handleGeo(request, env, ctx, url);
        }

        // Groq AI endpoints
        else if (path.startsWith('/api/ai/')) {
          response = await handleAi(request, env, ctx, url);
        }

        // Device registration/management
        else if (path === '/api/devices' || path.startsWith('/api/devices/')) {
          response = await handleDevices(request, env, ctx, url);
        }

        // Web push subscription management
        else if (path.startsWith('/api/push/')) {
          response = await handlePush(request, env, ctx, url);
        }

        // Alert CRUD + dispatch
        else if (path.startsWith('/api/alerts')) {
          response = await handleAlerts(request, env, ctx, url);
        }

        // Community reports + triage queue
        else if (path.startsWith('/api/reports') || path === '/api/queue') {
          response = await handleReports(request, env, ctx, url);
        }

        // Family circles + invite protocol
        else if (path.startsWith('/api/family')) {
          response = await handleFamily(request, env, ctx, url);
        }

        // Personal status, SOS dispatch, door logs
        else if (path === '/api/status' || path === '/api/sos' || path.startsWith('/api/door-logs')) {
          response = await handleStatus(request, env, ctx, url);
        }

        // Zones, safe points, routes, bootstrap, admin board
        else if (
          path === '/api/bootstrap' ||
          path.startsWith('/api/zones') ||
          path.startsWith('/api/admin')
        ) {
          response = await handleZones(request, env, ctx, url);
        }

        else {
          response = Response.json({ error: { code: 'not_found', message: 'Endpoint not found.' } }, { status: 404 });
        }
      } catch (e) {
        console.error('[worker] unhandled error:', e);
        response = Response.json({ error: { code: 'server.error', message: 'Internal server error.' } }, { status: 500 });
      }

      return withCors(response);
    }

    // Everything else → Workers Static Assets (SPA fallback for all non-API routes)
    return env.ASSETS.fetch(request);
  },

  // ── Cron trigger: runs hourly weather/seismic/flood review ──────────────────
  async scheduled(event, env, ctx) {
    ctx.waitUntil(
      runReview(env).catch(e => console.error('[cron] hourly review error:', e))
    );
  },
};

// ── SSE stream handler ─────────────────────────────────────────────────────────
// Architecture:
//   Client → EventSource(/api/stream) → Worker → WebSocket → SseBroker DO
//   Broadcasts arrive at DO via POST /broadcast → DO fans out to Worker WS → Worker writes SSE
async function handleStream(request, env, ctx, url) {
  const { device, error } = await requireDevice(request, env);
  if (error) return error;

  // Connect to the global SseBroker DO instance via WebSocket
  const brokerId = env.SSE_BROKER.idFromName('global');
  const broker = env.SSE_BROKER.get(brokerId);
  const wsResp = await broker.fetch(
    new Request(`https://do-internal/connect?deviceId=${encodeURIComponent(device.id)}`, {
      headers: { Upgrade: 'websocket' },
    })
  );
  const ws = wsResp.webSocket;
  ws.accept();

  // Create SSE response body via TransformStream
  const { readable, writable } = new TransformStream();
  const writer = writable.getWriter();
  const enc = new TextEncoder();

  // Clear heartbeat timer cleanly whenever the SSE stream closes or errors
  let cleared = false;
  let heartbeatTimer = null;
  const clearHB = () => {
    if (!cleared) {
      cleared = true;
      if (heartbeatTimer) clearInterval(heartbeatTimer);
    }
  };

  const write = (chunk) => writer.write(enc.encode(chunk)).catch(() => {
    clearHB();
    try { ws.close(); } catch {}
  });

  heartbeatTimer = setInterval(() => write(': heartbeat\n\n'), 30000);

  // Forward DO WebSocket messages → SSE chunks
  ws.addEventListener('message', (evt) => write(evt.data));
  ws.addEventListener('close', () => { clearHB(); writer.close().catch(() => {}); });
  ws.addEventListener('error', () => { clearHB(); writer.close().catch(() => {}); });
  writer.closed.then(clearHB, clearHB);

  // Push initial active alerts relevant to this device
  ctx.waitUntil((async () => {
    try {
      const supabase = getDb(env);
      const isStaff = ['verifier', 'responder', 'admin'].includes(device.role);
      const { data: active } = await supabase
        .from('alerts')
        .select('*')
        .in('status', ['queued', 'dispatching', 'active'])
        .neq('template_key', 'any.cancelled.v1')
        .gt('expires_at', new Date().toISOString());
      const relevant = (active ?? []).filter(a => {
        if (device.cell_lat && device.cell_lon) return isInAudience(device, a);
        return isStaff;
      });
      if (relevant.length > 0) {
        await write(`event: active_alerts\ndata: ${JSON.stringify(relevant)}\n\n`);
      }
    } catch (e) {
      console.error(JSON.stringify({ message: 'stream initial alerts error', error: e?.message ?? String(e) }));
    }
  })());

  return new Response(readable, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      ...CORS_HEADERS,
    },
  });
}
