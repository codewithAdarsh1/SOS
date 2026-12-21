# Chetawani (चेतावनी)

A localized community disaster early-warning, evacuation routing, family safety, and AI-assisted emergency dispatch PWA engineered for **all of Nepal** (Terai, Hills, and Himalayas).

**This is a community safety prototype. Always follow official instructions from local authorities and Nepal NDMA.**

## Key Capabilities
- **Universal Nepal Geo-Discovery:** Detects GPS coordinates anywhere in Nepal (`zoom=14` bilingual English/Nepali locality labels + `/api/geo/search`), discovers real nearby hospitals, schools, monasteries, parks, and shelters via **OpenStreetMap Overpass + Nominatim**, and computes real walking routes via **OSRM**.
- **Strict Affected-Area Geofencing:** Every `watch`, `warning`, and `emergency` alert is strictly filtered to devices inside `radius_m + 1500m` of the epicenter (`isInAudience`). Alerts can be cleanly dismissed via `alert_cancelled` SSE events.
- **Groq AI Watchdog (`openai/gpt-oss-120b`):** Screens citizen reports for spam/noise, drafts necessity-checked bilingual alerts, recommends Watch/Warning alerts for 1-click Admin confirmation & dispatch, and automatically triggers critical Emergency bypass alerts during extreme seismic/flash-flood emergencies.
- **Citizen vs Staff Portal Isolation:** Dedicated citizen interface with hardware SOS Morse vibration + 853/960 Hz civil defense siren, separated from the `/staff-login` & `/staff` Operations Board (`Verifier`, `Responder`, `Admin`) backed by **Supabase PostgreSQL** and a **SHA-256 tamper-evident audit chain**.

## Quick Start
```bash
npm install
cp .env.example .env   # Fill Supabase, VAPID, team codes, and GROQ_API_KEY
npm run build --workspace=frontend
npm start --workspace=backend
# → http://localhost:8080
```

## Team Codes (`.env`)
- `VERIFIER_CODE` → Verifier (triages reports, sends Watch/Warning, proposes Emergency)
- `RESPONDER_CODE` → Responder (two-person Emergency approval, live Responder SOS Map, door logs)
- `ADMIN_CODE` → Admin (Overview & AI Watchdog confirmation, zones/safe points CRUD, RBAC, config, audit chain)

Log in via **Settings → Open Staff Command Portal** or `/staff-login`.

## Running Tests
```bash
npm test --workspace=backend
```

## Documentation Index
- [`docs/SOURCES_AND_CREDITS.md`](./docs/SOURCES_AND_CREDITS.md) — Complete registry of all external APIs (OSM Tiles/Overpass/Nominatim, OSRM, Open-Meteo, USGS, Groq, Supabase), fonts, icons, licenses, and caches.
- [`docs/ARCHITECTURE_AND_AI_FLOW.md`](./docs/ARCHITECTURE_AND_AI_FLOW.md) — Universal location discovery, geofenced Watch/Warning/Emergency pipeline, AI Watchdog confirmation vs emergency bypass flow, and Citizen/Staff separation.
- [`docs/DECISIONS.md`](./docs/DECISIONS.md) — Foundational design decisions log.
