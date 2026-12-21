# DECISIONS.md — Chetawani Hackathon Edition

Decisions made during the build that were not fully specified or where a choice between safe defaults was made.

## D-01 SQLite WAL mode
Using `PRAGMA journal_mode = WAL` for better concurrent reads during SSE streaming.
Section 20.7 required this.

## D-02 Audience selection distance
Using haversine distance to check if a device's rounded lat/lon is within `radius_m + 1500 m` of the alert centre.
Section 20.11 (8A hackathon edition): "within radius plus 1.5 km".

## D-03 Photos in v1
Photos are disabled in v1 (as per Section 20.14: "No photos in v1"). The report form accepts a text description only. `f_m = 0` in all scoring.

## D-04 LLM triage
LLM triage is off by default (as per Section 20.1). The rules-only score (8B) is used. `ai_triage_enabled` config key is false.

## D-05 Re-alarm via SSE
Since there is no SMS, re-alarm uses web push + SSE (Section 20.9). The SSE channel also carries family status updates and queue updates.

## D-06 Route drawing
Admin draws routes on the map using a click-to-add interface (Section 20.11, 8F hackathon edition). There is no automatic routing. A compass fallback is always shown.

## D-07 Nepali digit display
Default follows the browser locale. Nepali digits can be toggled in Settings. Phone numbers are always entered in Western digits.

## D-08 Audio unlock
Due to browser autoplay restrictions, the onboarding wizard includes a "Test the alarm" step that unlocks audio. The `audio_unlocked` flag on the device row tracks this.

## D-09 Service worker scope
The service worker is registered at `/sw.js` with scope `/`. It caches the app shell and the last `/api/bootstrap` response.

## D-10 Family circle name
When a device creates a family circle and has no name set, the circle is named "My family" (localised).
