// do/sseBroker.js — Durable Object: global SSE pub/sub broker.
// Worker instances connect here via WebSocket (hibernation API);
// each tag = device ID, so getWebSockets(deviceId) fans out to the right connections.

export class SseBroker {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request) {
    const url = new URL(request.url);

    // POST /broadcast — routes SSE payload to target device IDs
    if (url.pathname === '/broadcast' && request.method === 'POST') {
      const { deviceIds, event, data } = await request.json();
      this._broadcast(deviceIds, event, data);
      return Response.json({ ok: true });
    }

    // GET /ping — health / connected count
    if (url.pathname === '/ping') {
      return Response.json({ connected: this.ctx.getWebSockets().length });
    }

    // GET /connect?deviceId=X — Worker SSE instance connects via WebSocket
    if (url.pathname === '/connect') {
      const deviceId = url.searchParams.get('deviceId');
      if (!deviceId) return new Response('deviceId required', { status: 400 });
      if (request.headers.get('upgrade') !== 'websocket') {
        return new Response('Expected websocket upgrade', { status: 426 });
      }

      const { 0: client, 1: server } = new WebSocketPair();
      // Tag with deviceId so getWebSockets(deviceId) works for targeted delivery
      this.ctx.acceptWebSocket(server, [deviceId]);
      return new Response(null, { status: 101, webSocket: client });
    }

    return new Response('not found', { status: 404 });
  }

  _broadcast(deviceIds, event, data) {
    if (!deviceIds?.length) return;
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const deviceId of deviceIds) {
      for (const ws of this.ctx.getWebSockets(deviceId)) {
        try { ws.send(payload); } catch {}
      }
    }
  }

  // WebSocket hibernation callbacks — required even if empty
  webSocketMessage() {}
  webSocketClose() {}
  webSocketError() {}
}
