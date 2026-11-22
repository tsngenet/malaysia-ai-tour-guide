# Local hardening pass — 21 November 2026 (Singapore time)

Work performed on local branch `develop` (based on `integration/poi-firebase` @ `14dd86d`).
Nothing was pushed to GitHub and no Firebase project was contacted. All verification was local or against Firebase emulators with synthetic data.

## Changes made

| Area | Change |
|---|---|
| PWA installability | Generated 192/512 `any` + `maskable` icons from the app's own `IconBrandMark` SVG, plus favicon and Apple touch icon. Manifest now uses China-red `#C8102E` / cream `#FFFDF8` (previously blue `#075985`). Service worker precaches core assets and clears old caches. |
| SEO isolation | Added build-mode-aware `vite.config.js`: staging/local builds emit `noindex` + `Disallow: /`; only a production build bound to `msiatguide` emits an indexable homepage and sitemap. Tour codes and operator pages are never in the sitemap. |
| Test reliability | `test_integration.mjs` now polls `/health` for readiness instead of a fixed sleep, and fails the process if any individual check fails (previously it could report "All passed" with a FAIL line). |
| Bundle | Added manual chunks (React / Firebase / app) and lazy-loaded operator + POI screens. Anonymous QR passengers no longer download the Firebase SDK on first load (verified in Chromium: `firebaseSDK=false` on landing, `true` on operator). |
| Runtime bug | Fixed `ResizeObserver` callback in `PoiMapView.jsx` reading a null ref after unmount (`clientWidth` error); added a null guard to the hover handler. |
| Dependencies | Vite 5 → 6.4.4 (patched esbuild); added `@grpc/grpc-js` override to 1.14.7. `npm audit`: **0 vulnerabilities** (was 1 moderate + 6 high). |

## Verification results (all green)

| Suite | Result |
|---|---|
| `npm test` (route builder + API) | 26 + 5 PASS |
| `npm run test:unit` (POI unit) | 29 PASS |
| POI rules (Firestore + Storage emulators) | 34 PASS |
| Firestore rules emulator | 25 PASS |
| Storage rules emulator | 14 PASS |
| POI E2E (Auth + Firestore emulators, 390×844) | 10 PASS |
| `npm run build` | PASS |
| Chromium smoke of all 5 routes | no page/console errors |
| Chrome manifest check | no manifest errors; all 4 icons HTTP 200 |

Note: the emulator suites require Java 21+; JDK 21 was installed locally in this sandbox (SDKMAN), not committed.

## Still blocking production promotion

1. Physical Android install / QR / gestures / external directions — cannot be done in this sandbox.
2. Live staging verification (`msiatguide-staging`) — no Firebase credentials or CLI auth here.
3. POI master is still browser-local (no cloud sync, no Firestore reviewer approval UI, no media upload UI).
4. Role-claim provisioning and production driver accounts.
5. Staging share URL for Felix's device check.
6. **Explicit owner approval before any production deployment.**

No production deploy was performed. Production remains at the previously recorded hosting version; this branch's POI integration has not been promoted.
