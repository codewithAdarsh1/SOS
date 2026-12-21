// core/audit.js — Hash-chained audit log — Workers-compatible (SubtleCrypto replaces Node createHash)
import { getDb } from '../db.js';

async function sha256hex(str) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('');
}

async function hashRow(row, prevHash) {
  const normAt = row.at ? new Date(row.at).toISOString() : '';
  const payload = `${normAt}|${row.actor}|${row.role}|${row.action}|${row.entity}|${row.entity_id}|${row.details}|${prevHash ?? ''}`;
  return sha256hex(payload);
}

export async function writeAudit(supabase, { actor, role, action, entity, entityId, details = {} }) {
  const { data: last } = await supabase.from('audit_log')
    .select('hash').order('id', { ascending: false }).limit(1).single();

  const prevHash = last?.hash ?? null;
  const at = new Date().toISOString();
  const detailsStr = JSON.stringify(details);
  const row = { at, actor, role, action, entity, entity_id: entityId ?? null, details: detailsStr };
  const hash = await hashRow({ ...row }, prevHash);

  await supabase.from('audit_log').insert({ ...row, prev_hash: prevHash, hash });
}

export async function verifyAuditChain(supabase) {
  const { data: rows } = await supabase.from('audit_log').select('*').order('id', { ascending: true });
  if (!rows || rows.length === 0) return { ok: true, entries: 0 };

  let prevHash = null;
  for (const row of rows) {
    const expected = await hashRow(
      { at: row.at, actor: row.actor, role: row.role, action: row.action, entity: row.entity, entity_id: row.entity_id, details: row.details },
      prevHash,
    );
    if (expected !== row.hash) return { ok: false, tamperedId: row.id };
    prevHash = row.hash;
  }
  return { ok: true, entries: rows.length };
}
