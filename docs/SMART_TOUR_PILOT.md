# Smart tour pilot — checkpoint 1
Date: 2026-11-28 (Malaysia time)
Branch: feature/smart-tour-ipoh, based on 5c0f3a7.

- Pilot route follows the final driving screenshot dated 24 November 2026: Kellie's Castle, Tasik Cermin 1, CJ12 People's Park Chang Jiang White Coffee, Concubine Lane, Mural Art's Lane, Ah Meng Confection, Ipoh Railway Station, Ipoh Town Hall, Perak Cave Temple.
- Historical leg times: 26, 17, 5, 7, 5, 7, 6, 17 minutes (sum 90; Maps overview 89 minutes due to displayed rounding). Visit durations are proposals, not actual observations. Hotel transfers excluded. 10:30 local start, sample finish 16:15. Closing 16:30 for Perak Cave Temple is screenshot-derived and must be reconfirmed.
- Alternate Han Chin Pet Soo and Sam Poh Tong were not silently inserted into the final route. Seven POI candidates are staged in a separate review-only CSV; no coordinates or claims fabricated and no live records approved.
- Manual leg estimates tied to predecessor ID; changed routes flag missing estimates, including lower-confidence bridge calculations. Google Maps URLs split into at most three intermediate waypoints per segment; no API key required.
- Fixed local public lookup of drafts. Private local draft listing is filtered by authenticated UID, and published cache uses allowlisted fields. Browser local storage is not encryption; previously stored legacy records are retained and not exposed in the passenger UI.
- Existing route, integration and unit tests plus focused smart-tour tests and local mobile Playwright test. No production deployment, no new cloud schema, no data writes to live Firebase.
- Remaining: driver recorder, passenger poster, itinerary-aware assistant, emulator/publication and isolated preview verification.

## Checkpoint 2 - private driver recorder
- Separate driver-only recorder with actual arrival/departure, skip, notes, foreground GPS and original photo storage. Local IndexedDB, owner-scoped and optimistic revision checks; no cloud sync or encryption. GPS pauses in background; arrival confirmation is manual. JPEG EXIF GPS preferred, fresh device fix fallback, unknown remains unknown. Export JSON and original photos separately. No sharing of private data.
- Seven unit tests and real Auth/Firestore emulator mobile test passed (GPS, arrival, note, photo, departure, skip, reload, owner checks and account switch). Staging build passed.

## Checkpoint 3 - poster and itinerary-aware assistant
- Draft and confirmed published posters use bilingual timeline, optional user-authorized photos, PNG raster export and print styling. Drafts have no QR; confirmed snapshot QR decodes to the passenger link. Photos are intentionally not copied from screenshots, auto-published from recorder, or uploaded. PNG output is local.
- Offline route helper calculates next stop, remaining itinerary, finish time and entered closing risks from recorded progress; passenger guide uses the published plan only. Skipped preceding stops invalidate timing certainty. General cave queries no longer mistakenly match Batu Caves.
- Three poster model and four route assistant/fallback unit tests; mobile poster/recorder tests passed against demo Auth/Firestore, including true QR decoding and public passenger access. Original API provider remains disabled on static Hosting unless a backend is configured.
- Real traffic, live hours, paid AI and background GPS remain unimplemented. No credential changes, no production data or deployments.

## Checkpoint 4 - offline shell and public serialization
- Fixed publication of imported POIs and legacy sample stops by restricting nested public fields to the existing Firebase rules. Unreviewed POI snapshots expose name-only details, not unreviewed narration/media/coordinates. Private drafts retain the original metadata. No rule relaxation; public custom stop languages follow the current en/zh/ms/ta allowlist.
- Build-versioned service worker precaches only static public assets, excludes arbitrary API responses and cross-origin requests, uses offline shell fallback for recognized app navigation, and waits for existing tabs to close before activation. Development server does not register a worker.
- 26 route + 5 API + 52 unit checks passed. Combined POI mobile emulator suite 11/11 passed, including imported POI publication, anonymous passenger access, duplicate detection and offline cloud-save warning. Built-app offline mobile emulator test passed: initial shell install, API excluded, authenticated reopen offline, local departure and reconnection persistence. Browser storage remains device-local; no guarantee after storage eviction or sign-out.
