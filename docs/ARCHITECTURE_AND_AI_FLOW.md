# Architecture, Universal Nepal Geo-Discovery & AI Alert Flow

## 1. Universal Location Detection & Evacuation Shelters (All of Nepal)

Chetawani works at any coordinate inside Nepal without pre-configuring a city:

1. **Dynamic Citizen GPS + Search (`App.jsx`, `screens/MapScreen.jsx`, `routes/geo.js`):**
   - Browser Geolocation watches citizen position (`latitude`, `longitude`), rounds coordinates to ~1 km privacy cells (`backend/src/routes/devices.js`), and calls `GET /api/geo/context?lat=...&lon=...` plus geo-filtered `GET /api/bootstrap?lat=...&lon=...`.
   - Any Nepal village, municipality, or town (e.g., *Lumbini*, *Pokhara*, *Biratnagar*, *Jumla*, *Ilam*) can also be searched directly in the Map tab via `GET /api/geo/search?q=...`.
2. **Adaptive Real-Time Shelter Discovery (`fetchOsmSafePlaces` in `routes/geo.js`):**
   - Reverse geocodes at Nominatim `zoom=14` (`accept-language=en` and `ne`) so rural localities (e.g., `Lumbini Bazaar · Lumbini Province`) resolve accurately.
   - Queries Overpass API (8 km widening to 18 km) for real hospitals, clinics, health posts, pharmacies, police/ward centres, monasteries/temples, community centres, shelters, schools, colleges, parks, and stadiums.
   - If Overpass times out or finds `< 3` places, falls back to Nominatim bounded search within `0.085°` (~9 km), widening automatically to `0.18°` (~20 km) and `0.35°` (~38 km district level) in sparse Himalayan/rural municipalities—never caching empty arrays.
   - Merges live OSM discoveries with Admin-verified `safe_points` within 35 km, sorted by Haversine distance.
3. **AI Auto-Suggested Evacuation Plan (`suggestEvacuationWithAI` + `/api/geo/context` + `/api/ai/evacuate`):**
   - Evaluates live weather (`rain3h`, `rain24h`), upcoming 6h forecast rainfall (`forecastRain6h`), wind gusts (`windMaxKmh`), storm codes (`stormRisk`), USGS earthquakes (`maxMag`), active geo alerts, and nearby shelters to auto-select the safest evacuation target and give step-by-step survival actions on Home and Map.
3. **Street-Level Evacuation Routing (`GET /api/geo/route`):**
   - Uses OSRM `foot` routing (`router.project-osrm.org`) for exact street walking paths + duration (~80 m/min) with automatic compass-line fallback when offline.

---

## 2. Strict Affected-Area Geofencing & Alert Tiers

No alert ever broadcasts blindly nationwide or across unrelated cities:

- **Audience Selection (`backend/src/core/audience.js`, `scoring.js`):**
  Every dispatched and fetched alert runs through `isInAudience(device, alert)` using Haversine distance against `(alert.center_lat, alert.center_lon)` within `alert.radius_m + 1500m`.
- **Hazard-Adaptive Footprint Radii (`backend/src/core/hazards.js`, `alerts.js`, `Composer.jsx`):**
  Alert geofence sizes adapt automatically to physical hazard spread so warnings hit only the affected community:
  - `landslide`: small localized slope/cut (`400m – 3500m`, default `1200m`)
  - `fire`: localized building/smoke perimeter (`300m – 3000m`, default `900m`)
  - `road_blocked`: corridor bottleneck (`500m – 5000m`, default `1500m`)
  - `flood`: larger floodplain / river basin (`2500m – 20000m`, default `6500m`)
  - `earthquake`: wide regional tremor footprint (`5000m – 45000m`, default `18000m`)
- **Hourly Terrain & Weather Cause Analysis (`routes/geo.js`, `jobs/review.js`, `core/aiMonitor.js`):**
  Every 1 hour (`0 * * * *`), Chetawani fetches a 5-point ~500m DEM elevation/slope stencil + Open-Meteo precipitation, forecast, wind, and `soil_moisture_0_to_7cm` alongside USGS earthquakes, classifying each active region as lowland floodplain vs steep slope so Groq AI understands the underlying physical cause.
- **Three Alert Tiers (`backend/src/core/stateMachine.js`):**
  - `watch` (Yellow — prepare / monitor)
  - `warning` (Orange — prepare to move)
  - `emergency` (Crimson — act now, triggers fullscreen Alarm UI + continuous Morse SOS vibration + 853/960 Hz civil siren)
- **Cooldown & Clean Cancellation (`backend/src/routes/alerts.js`):**
  Prevents duplicate overlapping alerts (`alert.duplicate_cooldown` unless staff explicitly chooses force-override). Cancelling an alert updates Supabase and sends an `alert_cancelled` SSE event so affected screens clear immediately without leaving phantom banners.

---

## 3. Autonomous AI Watchdog: Confirm vs Critical Bypass Flow

Implemented in `backend/src/core/groq.js`, `backend/src/core/aiMonitor.js`, `backend/src/jobs/review.js`, and `backend/src/routes/ai.js`:

```text
Live Citizen Report (score >= 45 or urgent AI tag) ──┐
Hourly Scheduler / Manual Scan (POST /api/ai/scan-threats) ─┼─> Collect Static Zones + Active User GPS Cells across Nepal
Live Open-Meteo (rain3h/rain24h) + USGS (maxMag) ────┘
                                                        │
                                                        ▼
                                        Groq LLM: evaluateAreaThreatWithAI()
                                                        │
            ┌───────────────────────────────────────────┼───────────────────────────────────────────┐
            ▼                                           ▼                                           ▼
     action: "none"                         action: "propose_admin"                    action: "auto_emergency_bypass"
   (Calm / noise suppressed;               (Elevated Watch / Warning threat)         (Extreme rain >= 90mm / Quake >= M6.0 /
    avoids unnecessary alerts)                          │                              multiple high-trust critical reports)
                                                        ▼                                           │
                                          Inserts alert: status='pending_approval'                  ▼
                                          auto_rule='ai_recommended', notifies Admin   Inserts active EMERGENCY alert:
                                                        │                              auto_rule='ai_emergency_bypass' +
                                                        ▼                              audit hash, dispatches ONLY to
                                          Admin clicks "Confirm & Send to              devices inside affected geo-radius!
                                          Affected Area Only" (POST /:id/approve)
                                                        │
                                                        ▼
                                          Dispatches push + SSE strictly to
                                          selectAudience(alert, devices)
```

---

## 4. Strict Citizen vs Staff Separation & Hard Phone SOS

- **Citizen Portal (`/`, `/family`, `/map`, `/alerts`, `/report`, `/settings`):** Clean safety shell without staff tools, triage queues, or broadcast controls.
- **Staff Command Portal (`/staff-login`, `/staff`):** Separate portal unlocked only with `VERIFIER_CODE`, `RESPONDER_CODE`, or `ADMIN_CODE` (verified server-side; all `/api/admin/*`, `/api/reports/queue`, `/api/alerts` creation, and `/api/ai/scan-threats` routes enforce `requireStaff` / `requireRole`).
- **Unified Panic-Proof SOS & Personal Danger UX (`Home.jsx`, `AlarmScreen.jsx`, `POST /api/sos`, `core/statusMeta.js`, `routes/family.js`):** Citizens control who receives **"I need help"** via a persistent 1-tap recipient selector (**`Family Only`**, **`Family + Police`**, or **`Police Only`**) plus optional **Silent mode**, editable both on the main status card and live inside the 5-second SOS countdown sheet (with instant **Send Now** and 1-tap **Also Alert Police Now** escalation when starting in Family-only mode). `family` personal alerts stay hidden from public/police Responder queues, while authorized recipients receive resolved area names, exact GPS coordinates, distance & compass direction, active alerts nearby, nearest shelter, and direct Map/Google Maps links. Marking **I'm safe** persists globally across tabs and resolves Responder pins via `sos_resolved`.
