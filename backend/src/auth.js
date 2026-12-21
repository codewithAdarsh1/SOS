// auth.js — Device token verification and role checks — Workers-compatible
import { getDb } from './db.js';

/** SHA-256 hex hash using SubtleCrypto (Workers-native, replaces Node createHash). */
export async function hashToken(token) {
  const data = new TextEncoder().encode(token);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Build a JSON error body. */
export function err(code, message, details = {}) {
  return { error: { code, message_key: code, message, details } };
}

/**
 * Verify Authorization: Bearer <token> header.
 * Returns { device } on success, or { error: Response } on failure.
 */
export async function requireDevice(request, env) {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!token) return { error: Response.json(err('auth.required', 'Authentication required.'), { status: 401 }) };

  const hash = await hashToken(token);
  const supabase = getDb(env);

  const { data: device, error: dbErr } = await supabase.from('devices').select('*').eq('token_hash', hash).single();
  if (dbErr || !device) return { error: Response.json(err('auth.invalid', 'Invalid token.'), { status: 401 }) };

  // Fire-and-forget last_seen update
  supabase.from('devices').update({ last_seen: new Date().toISOString() }).eq('id', device.id).then(() => {});

  return { device };
}

/**
 * Verify device AND require one of the given roles.
 * Returns { device } or { error: Response }.
 */
export async function requireRole(request, env, ...roles) {
  const result = await requireDevice(request, env);
  if (result.error) return result;
  if (!roles.includes(result.device.role)) {
    return { error: Response.json(err('auth.forbidden', 'You do not have permission to do this.'), { status: 403 }) };
  }
  return result;
}

/** Shorthand: requires verifier, responder, or admin. */
export async function requireStaff(request, env) {
  return requireRole(request, env, 'verifier', 'responder', 'admin');
}

/** Check a team code and return the new role string, or null if invalid. */
export function resolveTeamCode(code, env) {
  if (!code) return null;
  if (code === env.ADMIN_CODE) return 'admin';
  if (code === env.RESPONDER_CODE) return 'responder';
  if (code === env.VERIFIER_CODE) return 'verifier';
  return null;
}

/** Verify that device is already authed AND has one of the given roles (no re-fetch). */
export function checkRole(device, ...roles) {
  if (!roles.includes(device.role)) {
    return Response.json(err('auth.forbidden', 'You do not have permission to do this.'), { status: 403 });
  }
  return null;
}
