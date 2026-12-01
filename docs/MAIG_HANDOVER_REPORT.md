# Malaysia AI Interactive Guide (MAIG) — Continuous Development Handover Report

**Date:** 2026-12-01  
**Branch:** `feature/maig-continuous-dev` (reconciled from `feature/passenger-departures` @ `37ecae2` + QA-Cycle-03 updates from `feature/map-first-collector` @ `a3a6882`)  
**Official Public Application Name:** Malaysia AI Interactive Guide (MAIG)

## 1. Preserved Baseline & Branch Reconciliation
- `feature/map-first-collector` (`a3a6882` + uncommitted QA-Cycle-03 edits in `C:\Users\tsngenet\malaysia-ai-tour-guide`) preserved intact.
- `feature/passenger-departures` (`37ecae2` in `C:\Users\tsngenet\maig-passenger-release`) preserved intact.
- New reconciled branch `feature/maig-continuous-dev` created in `C:\Users\tsngenet\maig-passenger-release` combining both without overwriting either branch.

## 2. Implemented & Verified Scope
- **Standalone Passenger PWA & Map/GPS (`passenger.html`, `src/passenger.jsx`, `src/PassengerRouteMap.jsx`, `src/passenger.css`, `public/sw.js`, `public/manifest.webmanifest`):**
  - Georeferenced Leaflet map with route polyline, status-coded POI markers (current, upcoming, visited), live GPS current-location marker + accuracy circle, zoom `+`/`-` + presets (`Country`, `District`, `City`, `Walking`, `Pin detail`), `Fit route`, `Current stop`, `My location` / `Enable GPS`, and Google Maps external link.
  - Offline and poor-network resilience: service worker offline fallback for `/passenger.html`, `online`/`offline` and `tileerror` handling, and non-blocking reconnecting banner that preserves the last synced stop & map pins until the driver ends the session.
  - Responsive layout verified in Chromium at `360px`, `390px`, `412px`, `768px`, and `1280px` with zero horizontal overflow.
  - Expired invite link enforcement (`expiresAt` on `departureInvites/{token}` in `DepartureControl.jsx`, `passenger.jsx`, and `firestore.rules`).
- **Malaysia Attraction Database Schema & Importer (`src/poi/schema.js`, `src/poi/importer.js`):**
  - Extended `normalizePoi` and `displayName` to support `district`, `locality`, `lastVerifiedAt`, multilingual `en`/`ms`/`zh`/`yue` descriptions, and structured `narrative` fields (`historicalBackground`, `interestingFacts`, `hiddenGems`, `culturalSignificance`, `folklore` kept strictly separate from verified history).
  - Extended `entryFromCsvRecord` in `src/poi/importer.js` so CSV imports also preserve `ms`/`yue` fields, `district`, `locality`, `lastVerifiedAt`, and structured `narrative` columns alongside JSON imports.
  - No coordinates, historical facts, or visitor data fabricated; ready for ChatGPT tourism research ingestion.
- **Passenger & Driver Feedback (`src/passenger.jsx`, `src/AgencyInbox.jsx`, `firestore.rules`):**
  - Supports driver rating (1–5), optional journey rating (1–5), optional per-attraction feedback, verbatim written comments (no AI rewriting), optional external HTTPS agency form links, and atomic forwarding to `agencyFeedback/{agency}/responses/{sid}_{uid}` enforced by Firestore rules.
- **AI Readiness (`server.mjs`, `src/passenger.jsx`):**
  - Provider-independent `/api/ask` layer (Gemini REST, OpenAI-compatible endpoint, and local grounded fallback) with `en`, `ms`, `zh`, and `yue` (Cantonese) support, TTS locale metadata (`en-MY`, `ms-MY`, `zh-CN`, `zh-HK`), 30-minute TTL response cache, per-IP rate limiting, and daily external call cap (`AI_DAILY_LIMIT`).

## 3. Verification & Staging Deployment Summary
- **Secret Scan & GitHub Push:** `scripts/scan_secrets_and_config.mjs` clean (only demo/test/doc strings); `feature/maig-continuous-dev` pushed to `origin`.
- **Google Drive Backup:** Verified `maig-passenger-release.bundle` (`git bundle verify` OK, 17 refs), `MAIG_HANDOVER_REPORT.md`, `qa-records/`, and archived brain artifacts (`f95bae33-4707-46a4-9989-a1bdb53a531d`) saved with `SHA256-manifest.csv` at `G:\My Drive\Development Backups\2026-12-01_2345-MAIG-Resume`.
- `npm test` (26 route builder + 5 integration tests): **PASS**
- `npm run test:unit` (65 unit tests, including extended CSV POI import test): **PASS**
- `scripts/test_departures_emulator.mjs` (10 simultaneous drivers, 50 passengers / 60 concurrent users, reconnection, expired invite link rejection, session isolation, verbatim agency feedback): **PASS**
- `scripts/test_passenger_browser_responsive.mjs` (Playwright Chromium at 360/390/412/768/1280px, GPS granted & denied, offline map notice, multilingual switching, post-trip feedback): **PASS**
- `npm run preflight:staging`: **PASS** (`msiatguide-staging`)
- **Staging Deployment (`msiatguide-staging`):** Deployed `hosting` (33 files) and `firestore:rules` to `https://msiatguide-staging.web.app` (Passenger PWA: `https://msiatguide-staging.web.app/passenger.html`).

## 4. Remaining Blockers & Next Tasks
- **Bulk POI data ingestion:** Awaiting ChatGPT's curated tourism research dataset before bulk import (`src/poi/importer.js` ready for both JSON and CSV).
- **Live AI credentials:** `GEMINI_API_KEY` / `AI_API_KEY` to be supplied by user when ready; local grounded fallback and caching/rate limits are active in the interim.
- **Next tasks:** Run staging QA with real Android device GPS on `https://msiatguide-staging.web.app/passenger.html`, coordinate bulk POI dataset import with ChatGPT, and review agency reviewer custom claims provisioning.
