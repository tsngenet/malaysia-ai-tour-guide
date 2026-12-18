# MAIG Cloudflare acceptance — implementation checkpoint
Baseline: d1b1e675f1d71a6f1c446a5e509c7bd8236cdc05, PR #5.
This is a **partial implementation, not a release candidate**.

## What is implemented
- Paid voice defaults off in the browser and Pages /api/speak; a configured
  vendor key is not consent to generate audio. Existing VoiceStudio UI/assets
  are not edited. Both public and server flags require explicit "true".
- Removed shared Cloudflare AI response cache and disabled local shared cache
  for session, location, itinerary and conversation-specific requests. Fallback
  responses are not cached. Tests use fake providers and consume no credits.
- Versioned MAIG-only Supabase profile and itinerary SQL, plus standalone
  authentication/itinerary adapter, with local PGlite authorization tests.
  The adapter is intentionally **not wired** to the current Firebase runtime.
- 60-case registry and fail-closed live acceptance runner. G1–G4 are implemented;
  other cases report BLOCKED until actual scenario implementations exist.
  Neither a blocked check nor a simulated provider result can count as passing.
  Run npm run test:cloudflare:acceptance on an allowlisted Pages staging origin.

## Live preflight and deployment inventory
Read-only Cloudflare inspection: Pages project maig-staging, latest deployment
cded9fbb-c669-420c-b147-24d74e9dce1d, Git branch main with automatic production
deployments disabled; preview builds currently restricted to maig-staging-release.
Existing Workers: maig-staging, maig-voice-staging, drivercore-staging. The
repository's maig-live-staging Worker is not yet deployed under that name.
The existing preview build configuration lists Firebase variables; do not
activate this partial branch as the staging deployment.

The only visible Supabase organization is drivercore and its only listed project
is drivercore-staging. Obtain confirmation to provision a **separate** MAIG
project in Singapore at zero incremental cost. Never run MAIG migrations against
DriverCore. The provider's cost approval is required if it quotes a nonzero cost.

In this execution environment Chromium's launcher is installed but its binary
is missing. Playwright's browser download failed. On the existing live Pages
deployment G1 (PWA manifest) passed; the other 59 checks were blocked, including
G2–G4 by unavailable Chromium. No candidate was deployed.

## Required continuation before deployment
1. Provision and inspect the approved MAIG-only project; apply and verify
   migrations after reviewing RLS and auth configuration. Enable anonymous
   sign-in only with anti-abuse controls. Do not bypass email verification.
2. Complete POI/role metadata, transactional departure, invite/membership,
   ratings/storage migrations, with local and hosted authorization tests.
3. Integrate the adapter into the UI and replace all direct Firebase imports
   in src/passenger.jsx, src/DepartureControl.jsx, src/AgencyInbox.jsx,
   src/lib/liveVehicle.js, src/poi/runtime.js and src/lib/firebase.js consumers.
   Preserve existing user paths, camera, maps, POI screens and VoiceStudio.
4. Secure Cloudflare live Worker session creation and socket authorization
   against authoritative Supabase driver/membership checks, then test on the
   isolated Worker. Never allow silent Firebase vehicle fallback.
5. Implement the remaining 56 live acceptance scenarios, fixture cleanup,
   and proof of deployment identity. Build an independently installable
   candidate, deploy to isolated preview, and run the complete gate. No
   production deployment and no Firebase deployment.
6. Only after 60/60 valid checks pass on the candidate, promote to approved
   staging and repeat. Record real-device test separately.

Flags in .env.example document voice defaults; the separate MAIG backend staging
build profile, deploy workflow and live service credentials are not configured
yet. Do not claim migration or staging acceptance is complete.
