# Smart Tour Pilot v0.2 — map-first personal collector
Date: 28/11/2026 (Asia/Kuala_Lumpur)
Base: 8b5dbc7, branch feature/map-first-collector.
Existing v0.1 recovery bundle: ../Malaysia-Tour-v01-8b5dbc7.bundle (git bundle verify passed, complete history).

## Scope
- Driver-only workspace /#/driver, with Places, Tours, Map, Track and Settings. Passenger entry and existing itinerary builder remain intact. Existing planner links to My map & places.
- Map uses Leaflet with local coordinate grid, saved pins, selected points, GPS marker and segmented journey trails. Optional OpenStreetMap standard street tiles are off by default, user-triggered, attributed and not service-worker cached or prefetched. Public tile endpoint is a best-effort pilot service, not a commercial SLA. No Google API calls in the collector; external Google Maps links only.
- Save a location without itinerary using device GPS, map pin, manual coordinates or JPEG EXIF GPS. Missing metadata never silently uses unrelated current GPS. Optional names (English/Chinese), address, note, phone, five photos; custom lists and duplicate warning within 100m. Records are owner-scoped IndexedDB, unencrypted, local only; revision checks prevent stale writes. Photos are private blobs committed atomically with records. No master POI approval or cloud write from collector.
- Independent foreground GPS journey, manual arrival/departure, possible dwell after 3 minutes with bounded samples, no inference across gaps, actual duration and approximate distance. Explicit saved-place association, near-location check, repeat-visit statistics. GPS stops on hidden/suspended pages; no background promise. Do not operate while driving.
- Convert completed confirmed visits to an editable draft in the existing planner via owner-scoped sessionStorage handoff. Names and visit durations only by default; stop coordinates require explicit opt-in, no notes, phone, photos or GPS trail. Short stays are rounded up to 5 minutes for planner minimum. No automatic publication.
- Local JSON/CSV metadata, journey GPX and full JSON backup with original photos (48 MB total photo limit; 70 MB envelope limit). Same Firebase UID only, dry-run then merge, matching IDs skipped, existing active journey not overwritten. No cloud backup, no encryption; export before changing origin/device or clearing storage. v0.1 recorder data remains separate, not migrated by this backup.
- Economy mode: existing staging static-map provider is none, no paid Google API enabled in code or cloud. Google Cloud billing audit was blocked by the VM's service-account permissions/API access. No keys, quotas or billing settings changed. Future paid features require verified quotas, restricted credentials, explicit field masks and on-demand calls; Google budget alerts do not hard-cap spending.

## Evidence
- Route/API regression: 26 + 5 passed. Unit suite 61 passed, including new personal places, GPS dwell and backup tests.
- Mobile synthetic Firebase emulator test passed GPS place capture, original photo, duplicate warning, list, local search, opt-in OSM tile request handling (mocked tile responses), independent journey, repeat visits, reload, itinerary handoff, draft save/publication and passenger access, backup re-import, account isolation and layout.
- Built PWA test passed offline reopen, manual coordinate/photo capture, offline backup export and same-account restoration into clean browser, original photograph recovery and persistence.
- Existing recorder mobile emulator test passed. Final release verification and remaining regression evidence are captured separately by command output.

## Remaining
Automatic address lookup, search of unsaved external places, real-time route/traffic and opening hours, AI generation and cloud backup are deferred. No live Google services needed for this pilot. No real driver field test yet; no production changes.
