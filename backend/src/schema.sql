-- Chetawani SQLite Schema (Section 20.7)
-- Run with: PRAGMA journal_mode = wal; PRAGMA foreign_keys = on;

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT,
  role TEXT NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen','verifier','responder','admin')),
  lang TEXT NOT NULL DEFAULT 'ne',
  push_sub TEXT,
  cell_lat REAL, cell_lon REAL, cell_at TEXT,
  trust REAL NOT NULL DEFAULT 0.5,
  confirmed INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  perm_notify INTEGER NOT NULL DEFAULT 0,
  audio_unlocked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT
);

CREATE TABLE IF NOT EXISTS zones (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  name_i18n TEXT NOT NULL DEFAULT '{}',
  center_lat REAL NOT NULL,
  center_lon REAL NOT NULL,
  radius_m INTEGER NOT NULL,
  hazards TEXT NOT NULL,
  config TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS safe_points (
  id TEXT PRIMARY KEY,
  zone_id TEXT REFERENCES zones(id),
  kind TEXT NOT NULL,
  name TEXT NOT NULL,
  name_i18n TEXT NOT NULL DEFAULT '{}',
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  capacity INTEGER,
  verified_by TEXT,
  verified_at TEXT,
  expires_at TEXT,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS routes (
  id TEXT PRIMARY KEY,
  zone_id TEXT,
  safe_point_id TEXT REFERENCES safe_points(id),
  from_lat REAL,
  from_lon REAL,
  line TEXT NOT NULL,
  verified_by TEXT,
  verified_at TEXT,
  expires_at TEXT
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  hazard TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'watching',
  summary TEXT,
  opened_at TEXT NOT NULL DEFAULT (datetime('now')),
  resolved_at TEXT
);

CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id),
  hazard TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  dev_lat REAL,
  dev_lon REAL,
  description TEXT,
  client_created_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  status TEXT NOT NULL DEFAULT 'pending',
  score REAL,
  score_detail TEXT,
  cluster_id TEXT,
  incident_id TEXT,
  reviewed_by TEXT,
  reviewed_at TEXT
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  incident_id TEXT,
  tier TEXT NOT NULL CHECK (tier IN ('watch','warning','emergency')),
  hazard TEXT NOT NULL,
  template_key TEXT NOT NULL,
  params TEXT NOT NULL DEFAULT '{}',
  center_lat REAL NOT NULL,
  center_lon REAL NOT NULL,
  radius_m INTEGER NOT NULL,
  is_drill INTEGER NOT NULL DEFAULT 0,
  issued_by TEXT,
  auto_rule TEXT,
  approvals TEXT NOT NULL DEFAULT '[]',
  reason TEXT NOT NULL DEFAULT '{}',
  supersedes TEXT,
  issued_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
);

CREATE TABLE IF NOT EXISTS deliveries (
  alert_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT,
  received_at TEXT,
  PRIMARY KEY (alert_id, device_id, channel)
);

CREATE TABLE IF NOT EXISTS acks (
  alert_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('received','opened','safe','need_help')),
  at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (alert_id, device_id, action)
);

CREATE TABLE IF NOT EXISTS family_circles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS family_members (
  circle_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  relation TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  share_precise INTEGER NOT NULL DEFAULT 0,
  joined_at TEXT,
  PRIMARY KEY (circle_id, device_id)
);

CREATE TABLE IF NOT EXISTS family_invites (
  id TEXT PRIMARY KEY,
  circle_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  code_hash TEXT NOT NULL,
  code_prefix TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS status (
  device_id TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'unknown',
  message TEXT,
  lat REAL,
  lon REAL,
  precise INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS door_logs (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  alert_id TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  state TEXT NOT NULL,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS digests (
  id TEXT PRIMARY KEY,
  zone_id TEXT,
  generated_at TEXT NOT NULL DEFAULT (datetime('now')),
  signals TEXT NOT NULL,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
);

CREATE TABLE IF NOT EXISTS templates (
  key TEXT NOT NULL,
  lang TEXT NOT NULL,
  tier TEXT NOT NULL,
  headline TEXT NOT NULL,
  action TEXT NOT NULL,
  tts_text TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT,
  reviewed_at TEXT,
  PRIMARY KEY (key, lang)
);

CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  actor TEXT,
  role TEXT,
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details TEXT NOT NULL DEFAULT '{}',
  prev_hash TEXT,
  hash TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS consents (
  device_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  version TEXT NOT NULL,
  granted_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT,
  PRIMARY KEY (device_id, kind, version)
);

CREATE TABLE IF NOT EXISTS data_snapshots (
  id TEXT PRIMARY KEY,
  zone_id TEXT,
  source TEXT NOT NULL,
  fetched_at TEXT NOT NULL DEFAULT (datetime('now')),
  valid_until TEXT,
  payload TEXT NOT NULL
);
