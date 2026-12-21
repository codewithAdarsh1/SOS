// server.js — Main Express server (Supabase + Geo + Groq AI + Web Push + Tiles)
import './env.js';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { getDb } from './db.js';
import { configurePush } from './push.js';
import { requireDevice, err } from './auth.js';
import { registerClient } from './sse.js';
import { startReviewJob } from './jobs/review.js';
import { isInAudience } from './core/scoring.js';

// Routes
import deviceRoutes from './routes/devices.js';
import pushRoutes from './routes/push.js';
import alertRoutes from './routes/alerts.js';
import reportRoutes from './routes/reports.js';
import familyRoutes from './routes/family.js';
import statusRoutes from './routes/status.js';
import zoneRoutes from './routes/zones.js';
import tileRoutes from './routes/tiles.js';
import geoRoutes from './routes/geo.js';
import aiRoutes from './routes/ai.js';

const __dir = dirname(fileURLToPath(import.meta.url));
const PORT = parseInt(process.env.PORT ?? '8080');

const app = express();

app.use(helmet({
  crossOriginEmbedderPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      connectSrc: [
        "'self'",
        'https://api.open-meteo.com',
        'https://earthquake.usgs.gov',
        'https://nominatim.openstreetmap.org',
        'https://overpass-api.de',
        'https://router.project-osrm.org',
        ...(process.env.SUPABASE_URL ? [`https://${process.env.SUPABASE_URL.replace('https://', '')}`] : []),
      ],
      fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
      imgSrc: ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org', 'https://tile.openstreetmap.org'],
      workerSrc: ["'self'", 'blob:'],
      mediaSrc: ["'self'", 'blob:'],
      upgradeInsecureRequests: null,
    },
  },
}));

app.use(express.json({ limit: '64kb' }));

const reportLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 15,
  keyGenerator: (req) => req.device?.id ?? req.ip,
  handler: (req, res) => res.status(429).json(err('report_rate_limited', 'Too many reports. Wait before sending another.', { retry_after_s: 3600 })),
  skip: (req) => req.method === 'GET',
});

const statusLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  keyGenerator: (req) => req.device?.id ?? req.ip,
  skip: (req) => req.method === 'GET',
});

const codeLimiter = rateLimit({
  windowMs: 10 * 60 * 1000,
  max: 10,
  handler: (req, res) => res.status(429).json(err('code_rate_limited', 'Too many attempts.', { retry_after_s: 600 })),
});

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 1200,
  skip: (req) => req.path.startsWith('/tiles'),
});
app.use('/api', globalLimiter);

configurePush();

// API Routes
app.use('/api/tiles', tileRoutes);
app.use('/api/geo', geoRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/devices/role', codeLimiter);
app.use('/api/devices', deviceRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/reports', reportLimiter, reportRoutes);
app.get('/api/queue', (req, res, next) => { req.url = '/queue'; return reportRoutes(req, res, next); });
app.use('/api/family/invites/redeem-by-code', codeLimiter);
app.use('/api/family', familyRoutes);
app.use('/api/status', statusLimiter);
app.use('/api', statusRoutes);
app.use('/api', zoneRoutes);

// SSE stream — /api/stream
app.get('/api/stream', requireDevice, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  const hb = setInterval(() => { try { res.write(': heartbeat\n\n'); } catch {} }, 30000);
  res.on('close', () => clearInterval(hb));
  registerClient(req.device.id, res);

  // Send only active alerts relevant to this device's real area
  try {
    const supabase = getDb();
    const isStaff = ['verifier', 'responder', 'admin'].includes(req.device.role);
    const { data: active } = await supabase.from('alerts')
      .select('*')
      .in('status', ['queued', 'dispatching', 'active'])
      .neq('template_key', 'any.cancelled.v1')
      .gt('expires_at', new Date().toISOString());

    const relevant = (active ?? []).filter(a => {
      if (req.device.cell_lat && req.device.cell_lon) return isInAudience(req.device, a);
      return isStaff;
    });

    if (relevant.length > 0) {
      res.write(`event: active_alerts\ndata: ${JSON.stringify(relevant)}\n\n`);
    }
  } catch {}
});

// Invite redirect
app.get('/i/:token', (req, res) => res.redirect(`/add-family?invite=${encodeURIComponent(req.params.token)}`));

// Serve static frontend (prevent HTML/SW caching so updated mobile builds load immediately)
const staticDir = join(__dir, '../public');
app.use(express.static(staticDir, {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('sw.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('index.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    }
    if (filePath.endsWith('sw.js')) {
      res.setHeader('Service-Worker-Allowed', '/');
    }
  },
}));

// SPA fallback
app.get('*', (req, res) => {
  if (req.path.startsWith('/api')) return res.status(404).json(err('not_found', 'Endpoint not found.'));
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(join(staticDir, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`\n🚨 Chetawani (चेतावनी) running at http://localhost:${PORT}`);
  console.log('   Community prototype — not an official government alert system\n');
  startReviewJob();
});

export default app;
