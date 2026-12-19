# MAIG integrated staging

The Vite entry points are the existing MAIG app and passenger app. The operator route is /#/operator. Voice Studio is in the signed-in driver workspace under Settings. Provider actions remain disabled. The POI collection stays device-local.

## Deployment

1. Use a new MAIG Supabase project in Singapore. Inspect the empty project and apply the three migrations in filename order. Never use DriverCore credentials. Keep email confirmation on, configure the auth site URL and redirects for MAIG staging. Driver roles and agency claims come only from app metadata. Guest membership uses an opaque per-device secret and does not require anonymous Supabase sign-up.
2. Set VITE_MAIG_SUPABASE_URL and VITE_MAIG_PUBLISHABLE_KEY on the MAIG staging Pages environment for both build and Functions. The publishable key is the only key accepted by the client. Leave both paid voice settings off. Without these values the build permits the existing public itinerary reader but cannot authenticate or join live trips.
3. Deploy workers/live-session to maig-live-staging with its SQLite Durable Object binding. Supply MAIG_URL and MAIG_KEY for the same project (publishable key only). Verify /health reports configured. Use VITE_LIVE_WS_URL for a different MAIG staging subdomain. Keep LOCAL_TEST unset on Cloudflare. Authorize using the first WebSocket frame. Never log it or membership bodies. The Worker stores the current plan and last GPS fix. The service rejects stale locations, unauthorized roles and invalid plans.
4. Build with npm ci and npm run build -- --mode staging. Use the protected branch deployment on the existing maig-staging Pages project. Confirm both entry points, the same-origin weather and typed Ask handlers, and the Worker. No Firebase or production deployment. Use the signed-in live trip to test provider grounding. Other questions receive prepared fallback information.
5. Run npm run test:cloudflare:acceptance with MAIG_STAGING_URL and PLAYWRIGHT_CHROMIUM_EXECUTABLE. The original 60-item gate stays closed unless every assertion passes. A public-shell run cannot verify the integrated protected branch. Check physical Android separately. Keep the last known working staging deployment until the integrated environment passes.

## Local regression

Run npm run test:unit, npm run build, npm test, and CHROME_PATH=/path/to/chromium npm run test:recorded:browser. The recorded arrival test uses browser-only test adapters. For a full local integration run, install miniflare@3.20250718.2 in a scratch prefix and point MINIFLARE_MODULE to its dist/src/index.js. From repository root run the following with CHROME_PATH set. The disposable test build must never be uploaded.

```sh
tmp=$(mktemp -d)
node_modules/.bin/esbuild workers/live-session/index.js --bundle --format=esm --outfile="$tmp/worker.js"
VITE_MAIG_SUPABASE_URL=https://localtest.supabase.co VITE_MAIG_PUBLISHABLE_KEY=sb_publishable_loopback VITE_LIVE_WS_URL=http://127.0.0.1:8789 npm run build -- --mode staging --outDir "$tmp/app"
MAIG_TEST_DIST="$tmp/app" MAIG_TEST_WORKER="$tmp/worker.js" node .qa/local-integrated.mjs
```

This automated test uses PGlite and Miniflare with intercepted Auth and REST requests. It drives a real QR and two independent mobile Chromium contexts, changes the plan, plays test audio and ends the trip. It cannot establish hosted provider, device or deployment acceptance.
