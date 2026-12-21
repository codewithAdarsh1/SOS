-- ============================================================
-- Chetawani — PostgreSQL Schema for Supabase
-- Run this in: Supabase Dashboard → SQL Editor → New Query → Run
-- ============================================================

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT,
  role TEXT NOT NULL DEFAULT 'citizen' CHECK (role IN ('citizen','verifier','responder','admin')),
  lang TEXT NOT NULL DEFAULT 'ne',
  push_sub TEXT,
  cell_lat REAL, cell_lon REAL, cell_at TIMESTAMPTZ,
  trust REAL NOT NULL DEFAULT 0.5,
  confirmed INTEGER NOT NULL DEFAULT 0,
  rejected INTEGER NOT NULL DEFAULT 0,
  perm_notify INTEGER NOT NULL DEFAULT 0,
  audio_unlocked INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_seen TIMESTAMPTZ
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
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
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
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
  verified_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS incidents (
  id TEXT PRIMARY KEY,
  hazard TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'watching',
  summary TEXT,
  opened_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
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
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status TEXT NOT NULL DEFAULT 'pending',
  score REAL,
  score_detail TEXT,
  cluster_id TEXT,
  incident_id TEXT,
  reviewed_by TEXT,
  reviewed_at TIMESTAMPTZ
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
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
);

CREATE TABLE IF NOT EXISTS deliveries (
  alert_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  channel TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued',
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at TIMESTAMPTZ,
  received_at TIMESTAMPTZ,
  PRIMARY KEY (alert_id, device_id, channel)
);

CREATE TABLE IF NOT EXISTS acks (
  alert_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('received','opened','safe','need_help')),
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (alert_id, device_id, action)
);

CREATE TABLE IF NOT EXISTS family_circles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS family_members (
  circle_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  relation TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  share_precise INTEGER NOT NULL DEFAULT 0,
  joined_at TIMESTAMPTZ,
  PRIMARY KEY (circle_id, device_id)
);

CREATE TABLE IF NOT EXISTS family_invites (
  id TEXT PRIMARY KEY,
  circle_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  code_hash TEXT NOT NULL,
  code_prefix TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1,
  used_count INTEGER NOT NULL DEFAULT 0,
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS status (
  device_id TEXT PRIMARY KEY,
  state TEXT NOT NULL DEFAULT 'unknown',
  message TEXT,
  lat REAL,
  lon REAL,
  precise INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS door_logs (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  alert_id TEXT NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  state TEXT NOT NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS digests (
  id TEXT PRIMARY KEY,
  zone_id TEXT,
  generated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  reviewed_at TIMESTAMPTZ,
  PRIMARY KEY (key, lang)
);

CREATE TABLE IF NOT EXISTS config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id BIGSERIAL PRIMARY KEY,
  at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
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
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  PRIMARY KEY (device_id, kind, version)
);

CREATE TABLE IF NOT EXISTS data_snapshots (
  id TEXT PRIMARY KEY,
  zone_id TEXT,
  source TEXT NOT NULL,
  fetched_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  valid_until TIMESTAMPTZ,
  payload TEXT NOT NULL
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_reports_status ON reports(status);
CREATE INDEX IF NOT EXISTS idx_reports_cluster ON reports(cluster_id);
CREATE INDEX IF NOT EXISTS idx_reports_device ON reports(device_id);
CREATE INDEX IF NOT EXISTS idx_alerts_status ON alerts(status);
CREATE INDEX IF NOT EXISTS idx_alerts_expires ON alerts(expires_at);
CREATE INDEX IF NOT EXISTS idx_deliveries_alert ON deliveries(alert_id);
CREATE INDEX IF NOT EXISTS idx_acks_alert ON acks(alert_id);
CREATE INDEX IF NOT EXISTS idx_family_members_device ON family_members(device_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_at ON audit_log(at);

-- Seed: Config defaults
INSERT INTO config (key, value) VALUES
  ('auto_alerts_enabled', 'true'),
  ('cluster_radius_m', '750'),
  ('cluster_window_min', '30'),
  ('score_weights', '{"n":30,"t":20,"p":10,"d":20,"m":10,"f":10}'),
  ('thresholds', '{"watch":30,"warning_candidate":55,"auto_warning":60,"emergency_candidate":75}'),
  ('emergency_two_person_window_min', '10'),
  ('emergency_cooldown_min', '30'),
  ('expiry_hours', '{"watch":3,"warning":6,"emergency":12}'),
  ('qr_ttl_min', '10'),
  ('code_digits', '6'),
  ('invite_max_uses', '1'),
  ('ai_triage_enabled', 'false'),
  ('digest_cron', '0 * * * *'),
  ('max_reports_per_hour', '5'),
  ('ack_re_alarm_stages', '[60,180,300]')
ON CONFLICT (key) DO NOTHING;

-- Seed: Demo zone (Kathmandu)
INSERT INTO zones (id, name, name_i18n, center_lat, center_lon, radius_m, hazards, active)
VALUES (
  'zone-kathmandu',
  'Kathmandu Valley',
  '{"ne":"काठमाडौं उपत्यका","en":"Kathmandu Valley"}',
  27.7172, 85.3240, 20000,
  '["flood","landslide","earthquake","fire"]',
  1
) ON CONFLICT (id) DO NOTHING;

-- Seed: Safe points
INSERT INTO safe_points (id, zone_id, kind, name, name_i18n, lat, lon, capacity, active)
VALUES
  ('sp-civil-hospital', 'zone-kathmandu', 'hospital',
   'Civil Hospital', '{"ne":"सिभिल अस्पताल","en":"Civil Hospital"}',
   27.7187, 85.3238, 500, 1),
  ('sp-ratna-park', 'zone-kathmandu', 'evacuation',
   'Ratna Park', '{"ne":"रत्नपार्क","en":"Ratna Park"}',
   27.7049, 85.3148, 2000, 1),
  ('sp-tundikhel', 'zone-kathmandu', 'evacuation',
   'Tundikhel Ground', '{"ne":"टुँडिखेल","en":"Tundikhel Ground"}',
   27.7008, 85.3176, 5000, 1)
ON CONFLICT (id) DO NOTHING;

-- Seed: Routes
INSERT INTO routes (id, zone_id, safe_point_id, from_lat, from_lon, line)
VALUES (
  'route-kathmandu-01', 'zone-kathmandu', 'sp-tundikhel',
  27.7172, 85.3240,
  '[[27.7172,85.3240],[27.7100,85.3200],[27.7008,85.3176]]'
) ON CONFLICT (id) DO NOTHING;

-- Seed: Alert templates (English)
INSERT INTO templates (key, lang, tier, headline, action, tts_text) VALUES
  ('flood.watch.v1','en','watch','Flood Watch: Monitor water levels','Stay alert and prepare to evacuate','Flood watch issued. Monitor water levels and be ready to evacuate.'),
  ('flood.warning.v1','en','warning','FLOOD WARNING: Evacuate low areas now','Move to higher ground immediately','Flood warning. Move to higher ground immediately.'),
  ('flood.emergency.v1','en','emergency','FLOOD EMERGENCY: Life-threatening flooding','Evacuate immediately — do not wait','Emergency: Life-threatening flooding. Evacuate NOW.'),
  ('landslide.watch.v1','en','watch','Landslide Watch: Unstable slopes nearby','Avoid steep hillsides','Landslide watch. Avoid steep hillsides.'),
  ('landslide.warning.v1','en','warning','LANDSLIDE WARNING: Move away from slopes','Evacuate landslide-prone areas','Landslide warning. Evacuate landslide-prone areas now.'),
  ('landslide.emergency.v1','en','emergency','LANDSLIDE EMERGENCY','Evacuate immediately','Landslide emergency. Evacuate immediately.'),
  ('earthquake.watch.v1','en','watch','Earthquake Watch: Aftershocks possible','Stay away from damaged buildings','Earthquake watch. Aftershocks possible. Stay away from damaged buildings.'),
  ('earthquake.warning.v1','en','warning','EARTHQUAKE WARNING','Drop, cover, hold on','Earthquake warning. Drop, cover, and hold on.'),
  ('earthquake.emergency.v1','en','emergency','EARTHQUAKE EMERGENCY','Evacuate damaged buildings now','Earthquake emergency. Evacuate damaged buildings immediately.'),
  ('fire.watch.v1','en','watch','Fire Watch: Wildfire risk elevated','Avoid open burning','Fire watch. Avoid open burning.'),
  ('fire.warning.v1','en','warning','FIRE WARNING: Wildfire spreading','Prepare to evacuate','Fire warning. Prepare to evacuate.'),
  ('fire.emergency.v1','en','emergency','FIRE EMERGENCY','Evacuate immediately','Fire emergency. Evacuate immediately.'),
  ('road_blocked.watch.v1','en','watch','Road Blocked: Use alternate routes','Check road conditions','Road blocked. Use alternate routes.'),
  ('road_blocked.warning.v1','en','warning','ROAD BLOCKED WARNING','Avoid the area','Road blocked warning. Avoid the area.'),
  ('road_blocked.emergency.v1','en','emergency','ROAD EMERGENCY','Do not travel','Road emergency. Do not travel.'),
  ('other.watch.v1','en','watch','Community Alert: Stay informed','Follow official guidance','Community alert. Stay informed.'),
  ('other.warning.v1','en','warning','COMMUNITY WARNING','Take precautions','Community warning. Take precautions.'),
  ('other.emergency.v1','en','emergency','COMMUNITY EMERGENCY','Follow emergency instructions','Community emergency. Follow instructions immediately.'),
  ('any.cancelled.v1','en','watch','Alert Cancelled','Previous alert has been cancelled','Previous alert has been cancelled. Stand down.'),
  ('sos.received.v1','en','emergency','SOS Received: Someone needs help','Check on your neighbours','SOS received. Someone near you needs help.')
ON CONFLICT (key, lang) DO NOTHING;

-- Seed: Alert templates (Nepali)
INSERT INTO templates (key, lang, tier, headline, action, tts_text) VALUES
  ('flood.watch.v1','ne','watch','बाढी सतर्कता: पानीको स्तर निगरानी गर्नुहोस्','सतर्क रहनुहोस् र निकास तयार गर्नुहोस्','बाढी सतर्कता जारी गरिएको छ।'),
  ('flood.warning.v1','ne','warning','बाढी चेतावनी: तुरुन्तै सुरक्षित ठाउँ जानुहोस्','अग्लो ठाउँमा जानुहोस्','बाढी चेतावनी। अग्लो ठाउँमा जानुहोस्।'),
  ('flood.emergency.v1','ne','emergency','बाढी आपतकाल: जीवन संकट','तुरुन्तै निकास गर्नुहोस्','आपतकाल। तुरुन्तै निकास गर्नुहोस्।'),
  ('landslide.watch.v1','ne','watch','पहिरो सतर्कता','ढलानबाट टाढा रहनुहोस्','पहिरो सतर्कता।'),
  ('landslide.warning.v1','ne','warning','पहिरो चेतावनी','पहिरो क्षेत्रबाट निकास गर्नुहोस्','पहिरो चेतावनी।'),
  ('landslide.emergency.v1','ne','emergency','पहिरो आपतकाल','तुरुन्तै निकास गर्नुहोस्','पहिरो आपतकाल।'),
  ('earthquake.watch.v1','ne','watch','भूकम्प सतर्कता','क्षतिग्रस्त भवनबाट टाढा रहनुहोस्','भूकम्प सतर्कता।'),
  ('earthquake.warning.v1','ne','warning','भूकम्प चेतावनी','डक, कभर, होल्ड गर्नुहोस्','भूकम्प चेतावनी।'),
  ('earthquake.emergency.v1','ne','emergency','भूकम्प आपतकाल','तुरुन्तै निकास गर्नुहोस्','भूकम्प आपतकाल।'),
  ('fire.watch.v1','ne','watch','आगो सतर्कता','खुला ज्वाला नजलाउनुहोस्','आगो सतर्कता।'),
  ('fire.warning.v1','ne','warning','आगो चेतावनी','निकास तयार गर्नुहोस्','आगो चेतावनी।'),
  ('fire.emergency.v1','ne','emergency','आगो आपतकाल','तुरुन्तै निकास गर्नुहोस्','आगो आपतकाल।'),
  ('road_blocked.watch.v1','ne','watch','बाटो अवरुद्ध','वैकल्पिक बाटो प्रयोग गर्नुहोस्','बाटो अवरुद्ध।'),
  ('road_blocked.warning.v1','ne','warning','बाटो अवरुद्ध चेतावनी','क्षेत्रबाट टाढा रहनुहोस्','बाटो अवरुद्ध चेतावनी।'),
  ('road_blocked.emergency.v1','ne','emergency','बाटो आपतकाल','यात्रा नगर्नुहोस्','बाटो आपतकाल।'),
  ('other.watch.v1','ne','watch','सामुदायिक सतर्कता','आधिकारिक निर्देशन पालन गर्नुहोस्','सामुदायिक सतर्कता।'),
  ('other.warning.v1','ne','warning','सामुदायिक चेतावनी','सावधानी अपनाउनुहोस्','सामुदायिक चेतावनी।'),
  ('other.emergency.v1','ne','emergency','सामुदायिक आपतकाल','निर्देशन पालन गर्नुहोस्','सामुदायिक आपतकाल।'),
  ('any.cancelled.v1','ne','watch','सतर्कता रद्द गरियो','अघिल्लो सतर्कता रद्द गरिएको छ','सतर्कता रद्द गरिएको छ।'),
  ('sos.received.v1','ne','emergency','SOS प्राप्त: कसैलाई सहायता चाहिन्छ','छिमेकीहरूको जाँच गर्नुहोस्','SOS प्राप्त। कसैलाई सहायता चाहिन्छ।')
ON CONFLICT (key, lang) DO NOTHING;
