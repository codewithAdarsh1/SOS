// routes/tiles.js — Same-origin cached map tile proxy — Workers-compatible.
// Uses Workers Cache API instead of an in-memory Map.

const PROVIDERS = [
  (z, x, y) => ({
    url: `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)', Accept: 'image/png,image/*,*/*' },
    isBlocked: (resp, buf) => { const cc = (resp.headers.get('cache-control') || '').toLowerCase(); return cc.includes('no-cache') || buf.byteLength === 6672 || buf.byteLength === 6725; },
  }),
  (z, x, y) => ({
    url: `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/${z}/${y}/${x}`,
    headers: { 'User-Agent': 'ChetawaniNepalAlertApp/1.0 (+https://chetawani.local)', Accept: 'image/*,*/*' },
    isBlocked: () => false,
  }),
];

async function fetchTile(z, x, y) {
  for (const make of PROVIDERS) {
    const { url, headers, isBlocked } = make(z, x, y);
    try {
      const resp = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      if (!resp.ok) continue;
      const ctype = resp.headers.get('content-type') || 'image/png';
      if (!ctype.startsWith('image/')) continue;
      const buf = await resp.arrayBuffer();
      if (buf.byteLength < 150) continue;
      if (isBlocked(resp, buf)) continue;
      return { buf, contentType: ctype };
    } catch {}
  }
  return null;
}

// GET /api/tiles/:z/:x/:y.png
export async function handleTiles(request, _env, ctx, url) {
  const parts = url.pathname.split('/'); // ['', 'api', 'tiles', z, x, 'y.png']
  const z = parseInt(parts[3], 10);
  const x = parseInt(parts[4], 10);
  const yStr = parts[5] ?? '';
  const y = parseInt(yStr.replace('.png', ''), 10);

  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y) || z < 0 || z > 20 || x < 0 || y < 0) {
    return new Response(null, { status: 400 });
  }

  // Workers Cache API — persistent across isolate restarts
  const cache = caches.default;
  const cacheKey = new Request(`https://chetawani-tiles/${z}/${x}/${y}`);
  const cached = await cache.match(cacheKey);
  if (cached) {
    return new Response(cached.body, {
      headers: { 'Content-Type': cached.headers.get('Content-Type') ?? 'image/png', 'Cache-Control': 'public, max-age=86400', 'X-Tile-Cache': 'HIT' },
    });
  }

  const tile = await fetchTile(z, x, y);
  if (!tile) return new Response(null, { status: 502 });

  const tileResp = new Response(tile.buf, {
    headers: { 'Content-Type': tile.contentType, 'Cache-Control': 'public, max-age=86400', 'X-Tile-Cache': 'MISS' },
  });
  ctx.waitUntil(cache.put(cacheKey, tileResp.clone()).catch(() => {}));
  return tileResp;
}
