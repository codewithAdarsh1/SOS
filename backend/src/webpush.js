// webpush.js — RFC 8030 + RFC 8291 + RFC 8188 Web Push for Cloudflare Workers.
// Replaces the Node-only `web-push` npm package using SubtleCrypto.
import { getDb } from './db.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function b64urlEncode(buf) {
  const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf);
  let str = '';
  for (const b of bytes) str += String.fromCharCode(b);
  return btoa(str).replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');
}

function b64urlDecode(str) {
  const pad = (4 - str.length % 4) % 4;
  const binary = atob(str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function concat(...arrays) {
  const len = arrays.reduce((s, a) => s + a.byteLength, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const a of arrays) { out.set(new Uint8Array(a), off); off += a.byteLength; }
  return out;
}

/** HKDF-SHA-256 Extract: PRK = HMAC-SHA-256(salt, ikm) */
async function hkdfExtract(salt, ikm) {
  const k = await crypto.subtle.importKey('raw', salt, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', k, ikm));
}

/** HKDF-SHA-256 Expand: T(1) = HMAC-SHA-256(prk, info || 0x01)[0..len-1] */
async function hkdfExpand(prk, info, len) {
  const k = await crypto.subtle.importKey('raw', prk, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const t = new Uint8Array(await crypto.subtle.sign('HMAC', k, concat(info, new Uint8Array([1]))));
  return t.slice(0, len);
}

// ── VAPID JWT ─────────────────────────────────────────────────────────────────

async function createVapidJwt(endpoint, env) {
  const aud = new URL(endpoint).origin;
  const exp = Math.floor(Date.now() / 1000) + 43200; // 12h
  const sub = env.VAPID_EMAIL || 'mailto:chetawani@example.com';
  const enc = new TextEncoder();

  const hdr = b64urlEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const pld = b64urlEncode(enc.encode(JSON.stringify({ aud, exp, sub })));
  const toSign = enc.encode(`${hdr}.${pld}`);

  // VAPID_PUBLIC is base64url-encoded 65-byte uncompressed P-256 point (0x04 || x || y)
  const pubBytes = b64urlDecode(env.VAPID_PUBLIC);
  const xB64 = b64urlEncode(pubBytes.slice(1, 33));
  const yB64 = b64urlEncode(pubBytes.slice(33, 65));

  const privKey = await crypto.subtle.importKey(
    'jwk',
    { kty: 'EC', crv: 'P-256', d: env.VAPID_PRIVATE, x: xB64, y: yB64, key_ops: ['sign'] },
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );

  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privKey, toSign);
  return `${hdr}.${pld}.${b64urlEncode(sig)}`;
}

// ── RFC 8291 + RFC 8188 Payload Encryption ───────────────────────────────────

async function encryptPayload(plaintext, p256dhB64, authSecretB64) {
  const receiverPub = b64urlDecode(p256dhB64);
  const authSecret = b64urlDecode(authSecretB64);
  const enc = new TextEncoder();

  // Ephemeral sender EC key pair
  const senderPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'],
  );
  const senderPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', senderPair.publicKey));

  // Import receiver public key for ECDH
  const receiverKey = await crypto.subtle.importKey(
    'raw', receiverPub, { name: 'ECDH', namedCurve: 'P-256' }, false, [],
  );

  // ECDH shared secret (256 bits)
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'ECDH', public: receiverKey }, senderPair.privateKey, 256,
  ));

  // RFC 8291: PRK = HKDF-Extract(salt=authSecret, IKM=ecdh)
  const prk = await hkdfExtract(authSecret, ecdh);

  // RFC 8291: IKM = HKDF-Expand(PRK, "WebPush: info\x00" || receiverPub || senderPub, 32)
  const keyInfo = concat(enc.encode('WebPush: info\x00'), receiverPub, senderPubRaw);
  const ikm = await hkdfExpand(prk, keyInfo, 32);

  // Random 16-byte salt for RFC 8188 header
  const salt = crypto.getRandomValues(new Uint8Array(16));

  // RFC 8188: PRK2 = HKDF-Extract(salt=salt, IKM=ikm)
  const prk2 = await hkdfExtract(salt, ikm);

  // Content Encryption Key (16 bytes) and nonce (12 bytes)
  const cek = await hkdfExpand(prk2, enc.encode('Content-Encoding: aes128gcm\x00'), 16);
  const nonce = await hkdfExpand(prk2, enc.encode('Content-Encoding: nonce\x00'), 12);

  // AES-128-GCM encrypt: plaintext + delimiter 0x02
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const padded = concat(plaintext, new Uint8Array([2]));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonce }, aesKey, padded,
  ));

  // RFC 8188 header: salt(16) + rs(4 big-endian=4096) + idlen(1) + keyid(senderPub, 65)
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, 4096, false);
  const header = concat(salt, rsBytes, new Uint8Array([senderPubRaw.length]), senderPubRaw);
  return concat(header, ciphertext);
}

// ── Public API ────────────────────────────────────────────────────────────────

export function getVapidPublicKey(env) {
  return env?.VAPID_PUBLIC ?? null;
}

export function buildAlertPayload(alert) {
  let area = '';
  try {
    const p = typeof alert.params === 'string' ? JSON.parse(alert.params) : alert.params;
    area = p?.area ? ` in ${p.area}` : '';
  } catch {}

  const tierLabel = alert.tier === 'emergency'
    ? 'EMERGENCY'
    : alert.tier === 'warning'
      ? 'WARNING'
      : 'WATCH';
  const hazardName = (alert.hazard || 'hazard').replace(/_/g, ' ');
  const guidanceMap = {
    flood: 'Move to higher ground away from rivers immediately.',
    landslide: 'Move away from steep slopes and unstable hillsides.',
    earthquake: 'Drop, Cover, Hold On. Move to open ground away from buildings.',
    fire: 'Evacuate upwind and away from smoke and flames.',
    road_blocked: 'Avoid blocked corridor and use alternate high routes.',
  };
  const body = guidanceMap[alert.hazard] ?? `Open Chetawani for evacuation routes${area}.`;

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
    url: `/alert/${alert.id}`,
    title: `Chetawani ${tierLabel}: ${hazardName.toUpperCase()}${area}`,
    body,
  };
}

export async function sendPush(subscription, payload, env) {
  if (!env?.VAPID_PUBLIC || !env?.VAPID_PRIVATE) return { ok: false, reason: 'not_configured' };
  try {
    const sub = typeof subscription === 'string' ? JSON.parse(subscription) : subscription;
    const { endpoint, keys: { p256dh, auth } } = sub;

    const enc = new TextEncoder();
    const encrypted = await encryptPayload(enc.encode(JSON.stringify(payload)), p256dh, auth);
    const jwt = await createVapidJwt(endpoint, env);

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        Authorization: `vapid t=${jwt},k=${env.VAPID_PUBLIC}`,
        TTL: '86400',
        Urgency: payload?.tier === 'watch' ? 'normal' : 'high',
      },
      body: encrypted,
    });

    if (resp.ok || resp.status === 201) return { ok: true };
    return { ok: false, reason: resp.status };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

export async function dispatchAlert(alert, audience, env) {
  if (!env?.VAPID_PUBLIC || !env?.VAPID_PRIVATE || !audience.length) return 0;
  const supabase = getDb(env);
  const payload = buildAlertPayload(alert);
  let sent = 0;

  // Insert delivery records
  await supabase.from('deliveries').upsert(
    audience.map(d => ({ alert_id: alert.id, device_id: d.id, channel: 'push', status: 'queued' })),
    { onConflict: 'alert_id,device_id,channel' },
  );

  await Promise.allSettled(
    audience.filter(d => d.push_sub).map(async (d) => {
      const result = await sendPush(d.push_sub, payload, env);
      const status = result.ok ? 'sent' : 'failed';
      await supabase.from('deliveries')
        .update({ status, sent_at: new Date().toISOString() })
        .eq('alert_id', alert.id).eq('device_id', d.id).eq('channel', 'push');
      if (result.ok) sent++;
    }),
  );
  return sent;
}
