# Sources, External APIs, Libraries & Attribution

Every external data feed, geospatial service, AI provider, font, icon pack, and runtime dependency used by **Chetawani (चेतावनी)** is documented below with exact endpoints, purpose, attribution/license terms, and local caching behaviour.

---

## 1. Geospatial, Maps & Universal Nepal Evacuation Data

Chetawani never relies on hard-coded Kathmandu-only safe places. For any latitude/longitude inside Nepal, nearby shelters, hospitals, schools, open grounds, and street walking routes are discovered dynamically from live OpenStreetMap ecosystems:

| Service | Upstream Endpoint / URL | Role in Chetawani | Caching & Fallback | Attribution / License |
|---|---|---|---|---|
| **OpenStreetMap Standard Tiles** (via same-origin proxy) | `https://tile.openstreetmap.org/{z}/{x}/{y}.png` served through `GET /api/tiles/:z/:x/:y.png` | Renders multilingual street/landmark maps without exposing client browsers to strict referer blocking. Rejects `no-cache` placeholder PNGs (`6672` / `6725` bytes). | 24-hour LRU in-memory tile cache (`MAX_CACHE = 800`), falls back to ArcGIS World Street Map. | © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (ODbL) |
| **ArcGIS World Street Map** | `https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}` | Automatic fallback tile provider inside `/api/tiles/:z/:x/:y.png` if OSM returns an error or blocked tile. | Same 24-hour tile cache (`800` tiles). | Esri / HERE / Garmin / OpenStreetMap contributors |
| **OSM Nominatim Reverse Geocode** | `https://nominatim.openstreetmap.org/reverse?format=json&lat=...&lon=...&zoom=14&accept-language=en` | Resolves any Nepal coordinate (municipality, bazaar, VDC, ward/locality + province). Falls back to Komoot Photon reverse if throttled. | 12-hour in-memory geo cache (`GEO_CACHE`). | © OpenStreetMap contributors (ODbL); complies with custom `User-Agent: ChetawaniNepalAlertApp/1.0` |
| **OSM Nominatim Place Search** | `https://nominatim.openstreetmap.org/search?format=jsonv2&q=...&countrycodes=np&accept-language=en&limit=6` | Powers `GET /api/geo/search?q=...` so users or responders can jump to any Nepal town/village (`Ilam`, `Lumbini`, `Pokhara`, `Jumla`, `Namche`, `Dhangadhi`). | Direct upstream query (`6s` timeout). | © OpenStreetMap contributors (ODbL) |
| **Overpass API + Mirror (Primary POI Discovery)** | `https://overpass-api.de/api/interpreter` & `https://maps.mail.ru/osm/tools/overpass/api/interpreter` | Queries OSM nodes/ways/relations (`nwr`) within 10 km tagged `amenity` (`hospital`, `clinic`, `health_post`, `community_centre`, `shelter`, `school`, `college`, `police`, `townhall`, `place_of_worship`), `emergency=assembly_point`, and `leisure` (`park`, `pitch`, `stadium`). | 6-hour LRU cache when non-empty; `8.5s` timeout. Never caches empty results. | © OpenStreetMap contributors (ODbL) |
| **Komoot Photon & Nominatim Bounded Search (Adaptive Fallback)** | `https://photon.komoot.io/api/` & `https://nominatim.openstreetmap.org/search?viewbox=...&bounded=1&countrycodes=np` | Runs if Overpass returns `< 3` POIs: searches hospitals, schools, monasteries/temples, and parks within `0.14°–0.18°`, widening to `0.38°` (~42 km) for sparse Himalayan districts while filtering generic/road noise. | Cached only when `places.length > 0`. Merged with Admin-verified `safe_points` within 35 km. | © Komoot / OpenStreetMap contributors (ODbL) |
| **OSRM Foot Routing Engine** | `https://router.project-osrm.org/route/v1/foot/{fromLon},{fromLat};{toLon},{toLat}?overview=full&geometries=geojson` | Calculates real street-level walking evacuation polylines, exact walking distance, and ETA (~80 m/min) to any shelter/hospital in Nepal. | 1-hour route cache per rounded coordinate pair; graceful straight-line compass fallback if offline. | [Project OSRM](https://project-osrm.org/) (BSD-2-Clause) + OpenStreetMap road graph |

---

## 2. Live Environmental, Seismic, Fire, River & Global Disaster Telemetry

Used both per-user (`GET /api/geo/context`) and by the hourly scheduler / autonomous AI Watchdog (`backend/src/jobs/review.js` & `backend/src/core/aiMonitor.js`):

| Data Source | Upstream Endpoint / URL | Signals Extracted | Cache | Attribution / License |
|---|---|---|---|---|
| **Open-Meteo Weather API** | `https://api.open-meteo.com/v1/forecast?latitude=...&longitude=...&hourly=precipitation,wind_speed_10m,weather_code,temperature_2m,soil_moisture_0_to_7cm&past_days=1&forecast_days=1&timezone=Asia/Kathmandu` | Observed 3h/24h precipitation (`rain3h`, `rain24h`), 6h forecast (`forecastRain6h`), soil moisture (`0–7cm`), wind gusts (`windMaxKmh`), storm codes (`stormRisk`), temperature | 20 min | [Open-Meteo](https://open-meteo.com/) (CC BY 4.0) |
| **Open-Meteo Elevation DEM API** | `https://api.open-meteo.com/v1/elevation?latitude=...&longitude=...` (5-point ~500m stencil) | Elevation (m), relief drop (m), slope angle (`slopeDeg`) → terrain class (`lowland_flat`, `hilly`, `steep_mountain`, `high_altitude`) | 24 h | [Open-Meteo Elevation / SRTM / Copernicus DEM](https://open-meteo.com/en/docs/elevation-api) (CC BY 4.0) |
| **Open-Meteo Flood API** | `https://flood-api.open-meteo.com/v1/flood?latitude=...&longitude=...&daily=river_discharge_max&forecast_days=3&timezone=Asia/Kathmandu` | Maximum river discharge (m³/s) next 3 days → `riverDischargeMax`, `riverFloodRisk` (≥ 300 m³/s flash-flood flag). AI prompt includes threshold context (≥ 800 m³/s = severe). | 3 h | Open-Meteo Flood / GloFAS (CC BY 4.0) |
| **USGS Earthquake Hazards Program (FDSNWS)** | `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=...&latitude=...&longitude=...&maxradiuskm=250&orderby=magnitude&limit=5` | Strongest seismic magnitude (`maxMag`) within 250 km, past 24 h | Per-request | U.S. Geological Survey (Public Domain) |
| **NASA FIRMS — MODIS NRT Fire Hotspots** | `https://firms.modaps.eosdis.nasa.gov/api/area/csv/FIRMS:MODIS_NRT/{bbox}/1` | Active fire hotspot count (`activeFires`) within 50 km bounding box, past 1 day. Any count ≥ 1 triggers fire hazard consideration; ≥ 5 can trigger auto-bypass. | 1 h | [NASA FIRMS](https://firms.modaps.eosdis.nasa.gov/) (Public Domain / NASA EOSDIS) |
| **GDACS Global Disaster RSS** | `https://www.gdacs.org/xml/rss.xml` | Parses `<item>` blocks from the Global Disaster Alert and Coordination System RSS feed for Nepal-affecting events: level (`green`/`orange`/`red`) + event title. Orange = elevated, Red = confirmed major hazard. | 30 min (shared across all requests) | [GDACS](https://www.gdacs.org/) (UN/JRC — public use) |

---

## 3. Artificial Intelligence Inference (Groq Cloud)

All AI intelligence runs on the backend (`backend/src/core/groq.js` and `backend/src/core/aiMonitor.js`) with graceful heuristic fallbacks whenever offline or unconfigured:

| Component | Endpoint & Models | Responsibilities |
|---|---|---|
| **Groq OpenAI-Compatible Chat Completions API** | `https://api.groq.com/openai/v1/chat/completions`<br>Primary model (`GROQ_MODEL`): `openai/gpt-oss-120b`<br>Automatic fallback chain: `openai/gpt-oss-120b` → `openai/gpt-oss-20b` → `qwen/qwen3.8-27b` → `llama-3.3-70b-versatile` | 1. **Anti-spam & urgency triage** (`triageReportWithAI`)<br>2. **Alert necessity check & bilingual drafting** (`draftAlertWithAI`)<br>3. **Autonomous Watchdog threat assessment** (`evaluateAreaThreatWithAI`): given terrain class, slope, soil moisture, rain, forecast, wind, quake magnitude, **activeFires** (NASA FIRMS), **riverDischargeMax** (Open-Meteo Flood), and **gdacsAlert** (GDACS RSS) — decides `none`, `propose_admin`, or `auto_emergency_bypass`.<br>4. **Nationwide AI Evacuation Planner** (`suggestEvacuationWithAI`): same 9 signals + real OSM safe places — picks optimal shelter and evacuation steps.<br>5. **Executive Operations Brief & Citizen advice** (`buildSituationBriefWithAI`, `getSafetyAdviceWithAI`) |

> [!NOTE]
> The AI prompt explicitly references fire thresholds (≥ 1 hotspot = check; ≥ 5 hotspots + dense area = bypass candidate), river thresholds (≥ 300 m³/s flash-flood risk; ≥ 800 m³/s = severe), and GDACS levels (orange = elevated; red = confirmed major hazard → bypass candidate). This prevents the AI from ignoring satellite-confirmed fire or UN-verified disasters.

*Note on environment loading:* `backend/src/env.js` loads project `.env` with `dotenv.config({ override: true })` prior to ES module initialization so project credentials take precedence cleanly.

---

## 4. Database, Realtime & Push Notifications

| Service / Protocol | Package / Implementation | Usage |
|---|---|---|
| **Supabase (PostgreSQL)** | `@supabase/supabase-js` (`^2.49.4`), schema in `backend/src/supabase_schema.sql` | Stores `devices`, `zones`, `safe_points`, `routes`, `alerts`, `reports`, `acks`, `status`, `family_circles`, `family_members`, `door_logs`, `audit_log`, `templates`, `config`, `data_snapshots`, `digests`. |
| **Server-Sent Events (SSE)** | Native Node/Express stream at `GET /api/stream` (`backend/src/sse.js`) | Pushes geo-filtered alerts, `alert_cancelled` revocations, `ai_proposal` staff alerts, enriched `family_status`, `sos_alert` / `sos_resolved`, and queue updates in real time. |
| **W3C Web Push (VAPID)** | `web-push` (`^3.6.7`, `backend/src/push.js`) | Delivers background browser/mobile emergency push alerts without Firebase/Google Play Services dependencies. |
| **Tamper-Evident Audit Chain** | SHA-256 hash chain in `backend/src/core/audit.js` | Links every alert creation, AI proposal, AI emergency bypass, confirmation, cancellation, SOS, and RBAC change with `prev_hash` + `hash`. |

---

## 5. Typography, UI Icons, Audio/Haptics & Core Packages

| Asset / Library | Version / Origin | Usage & License |
|---|---|---|
| **Inter**, **JetBrains Mono**, **Noto Sans Devanagari** | Google Fonts (`frontend/index.html`) | Whisper-weight light display headings, neutral UI copy, monospace technical coordinates/metadata, and crisp Devanagari rendering (SIL Open Font License 1.1). |
| **Phosphor Icons** | `@phosphor-icons/react` (`^2.1.7`) | Minimal crisp line/duotone UI iconography (MIT License). |
| **Leaflet & React-Leaflet** | `leaflet` (`^1.9.4`), `react-leaflet` (`^4.2.1`) | Interactive slippy maps, radius circles, safe-point pins, family SOS focus markers, responder SOS map (BSD-2-Clause / Hippocratic-2.1). |
| **Express**, **Helmet**, **express-rate-limit**, **node-cron**, **zod** | `backend/package.json` | HTTP API server, security headers (CSP tuned for `/api/tiles`), request throttling, hourly telemetry/AI watchdog cron, schema validation. |
| **Web Audio API & Vibration API** | `frontend/src/utils/haptics.js` | Hardware SOS Morse vibration loop (`navigator.vibrate`) + dual-frequency civil defense emergency siren (`853 Hz` + `960 Hz`, no external audio file assets required). |
| **React**, **Vite**, **vite-plugin-pwa**, **i18next**, **qrcode**, **Vitest** | `frontend/package.json`, `backend/package.json` | PWA offline shell caching, English/Nepali localization, QR family pairing invites, algorithm test suite. |
