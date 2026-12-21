// db.js — Supabase client, Workers-compatible (env passed per-request)
import { createClient } from '@supabase/supabase-js';

const _clients = new WeakMap();

/**
 * Returns a Supabase client bound to the given env.
 * Reuses the client for the lifetime of the env object (request isolate).
 */
export function getDb(env) {
  if (!env?.SUPABASE_URL || !env?.SUPABASE_SECRET_KEY) {
    throw new Error('[db] SUPABASE_URL and SUPABASE_SECRET_KEY must be set as Wrangler secrets');
  }
  if (_clients.has(env)) return _clients.get(env);
  const client = createClient(env.SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  _clients.set(env, client);
  return client;
}

/** Read all config rows as a plain object (values JSON-parsed where possible). */
export async function getConfig(supabase) {
  const { data } = await supabase.from('config').select('key, value');
  if (!data) return {};
  const cfg = {};
  for (const row of data) {
    try { cfg[row.key] = JSON.parse(row.value); }
    catch { cfg[row.key] = row.value; }
  }
  return cfg;
}
