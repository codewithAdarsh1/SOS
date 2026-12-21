// test/audit.test.js — Audit chain tests (pure logic, no DB)
import { describe, test, expect } from 'vitest';
import { createHash } from 'crypto';

// ── Re-implement the core hash logic inline for unit testing ──────────────
function hashRow(row, prevHash) {
  const payload = `${row.at}|${row.actor}|${row.role}|${row.action}|${row.entity}|${row.entity_id}|${row.details}|${prevHash ?? ''}`;
  return createHash('sha256').update(payload).digest('hex');
}

function makeRow({ actor = 'device-1', role = 'citizen', action = 'test', entity = 'device', entity_id = '1', details = '{}' } = {}, prevHash = null) {
  const at = new Date().toISOString();
  const hash = hashRow({ at, actor, role, action, entity, entity_id, details }, prevHash);
  return { at, actor, role, action, entity, entity_id, details, prev_hash: prevHash, hash };
}

function verifyChain(rows) {
  if (!rows || rows.length === 0) return { ok: true, entries: 0 };
  let prevHash = null;
  for (const row of rows) {
    const expected = hashRow({ at: row.at, actor: row.actor, role: row.role, action: row.action, entity: row.entity, entity_id: row.entity_id, details: row.details }, prevHash);
    if (expected !== row.hash) return { ok: false, tamperedId: row.id ?? '?' };
    prevHash = row.hash;
  }
  return { ok: true, entries: rows.length };
}

// ─────────────────────────────────────────────────────────────────────────────

describe('Audit chain', () => {
  test('verifies an empty chain', () => {
    const result = verifyChain([]);
    expect(result.ok).toBe(true);
    expect(result.entries).toBe(0);
  });

  test('verifies a chain of multiple entries', () => {
    const row1 = makeRow({ action: 'device_registered' }, null);
    const row2 = makeRow({ action: 'role_changed' }, row1.hash);
    const row3 = makeRow({ action: 'alert_created' }, row2.hash);

    const result = verifyChain([row1, row2, row3]);
    expect(result.ok).toBe(true);
    expect(result.entries).toBe(3);
  });

  test('detects a tampered row', () => {
    const row1 = makeRow({ action: 'device_registered' }, null);
    const row2 = makeRow({ action: 'role_changed' }, row1.hash);

    // Tamper row2
    const tampered = { ...row2, action: 'admin_backdoor' };

    const result = verifyChain([row1, tampered]);
    expect(result.ok).toBe(false);
  });
});
