# Production release plan — Malaysia AI Tour Guide

Status: **PREPARED, AWAITING OWNER APPROVAL — NOT DEPLOYED**
Prepared: 21 November 2026 (Singapore time)

This plan turns the handoff's release checklist into an executable, reversible procedure. It contains no credentials and performs no deployment. Firebase actions below must be run by someone authenticated to the correct project.

---

## 1. Candidate identity

| Field | Value |
|---|---|
| Source branch | `develop` (local; based on `integration/poi-firebase`) |
| Source commit | `ad9960b6492bce5e1728cc2b1641044bd0889948` |
| Included hardening commits | `ac97b80` (icons/SEO/tests), `ca49bc4` (bundle/deps/bug fix), `ad9960b` (preflight + plan) |
| Previous integration commit | `14dd86d` (POI master + Firebase merge) |
| Frontend target | Firebase Hosting site of `msiatguide-staging` for rehearsal, then `msiatguide` for live |
| API target | Node `/api/ask` service; Cloud Run revision to be captured at preflight |
| Staging preview (handoff) | `https://msiatguide-staging--preview-5vq7u9kk.web.app` (may have expired) |
| Production (handoff) | `https://msiatguide.web.app` |

**Always re-run the preflight immediately before a release** — the hashes below are only valid for the commit above:

```bash
npm run preflight:staging      # needs .env.staging
npm run preflight:production   # needs .env.production
```

Recorded preflight hashes for this commit (with temporary test env files, since removed):

| Mode | dist SHA-256 |
|---|---|
| staging | `a702f245e3ff0711a76e85f570004ca34b71a399645b85a26da0edc631ef14a5` |
| production | `e1beb3a4291a72382a2ac284c2a4fd7b856e5756bf6b58ba97db36f51d0439a8` |

The preflight verifies: clean git tree, correct env binding, no placeholder/demo keys, emulators disabled, all local tests, project-ID isolation in the bundle, no emulator addresses, China-red manifest, four PWA icons, and correct `noindex`/`robots.txt` per mode.

---

## 2. Historical identifiers (for reconciliation and rollback)

From prior release records — these are **checkpoints, not the current candidate**. Verify which are still live before relying on them.

| Item | Identifier |
|---|---|
| Production release 9 Nov 2026 | Hosting `b1380b6f3121af0b`, source commit `2d2bd6b` |
| Prior live Hosting version | `79e3496cd46d8498` |
| Rollback preview snapshot | `https://msiatguide--pre-release-20261109-uz73z0oc.web.app` |
| Reported frontend fallbacks | Hosting `ed98aa371474fceb`, `fa5a251404237065`, `5594f1e14972a6ac`, `785c535a89d2d9f1` |
| Reported API revision | `msiatguide-api-00005-95h` (also referenced as revision `00003`) |
| Reported Ask Guide commit | `d268cd9`; SEO commit `11147c275664888ce35dbcd2101eeff181160ccb` |

**Action:** with cloud access, capture the current Hosting release and Cloud Run revision for both projects and confirm they match one consistent build before promotion. Do not assume the handoff's checkpoints are current.

---

## 3. Hard preconditions (all must be ticked)

- [ ] Owner (Felix) has given explicit approval for the production deployment.
- [ ] Physical Android device test completed on a fresh staging link (section 4, step 5).
- [ ] Live staging verification completed (section 4).
- [ ] Current Hosting release + Cloud Run revision captured and reconciled (section 2).
- [ ] Production driver accounts provisioned; role claims reviewed.
- [ ] `npm run preflight:staging` and `npm run preflight:production` both PASS for the same commit.
- [ ] Paid Gemini remains disabled; Ask Guide uses the grounded fallback with $0 provider cost.

---

## 4. Staging verification runbook

Use **only** `msiatguide-staging`. Every command passes `--project msiatguide-staging`; never a bare `firebase deploy`.

1. **Preflight and build**
   ```bash
   npm run preflight:staging
   # confirm noindex in dist/index.html and "Disallow: /" in dist/robots.txt
   ```

2. **Deploy rules first (read-only diff before writing)**
   ```bash
   npx firebase-tools firestore:rules:list --project msiatguide-staging   # inspect current
   npx firebase-tools deploy --project msiatguide-staging --only firestore:rules,storage
   ```

3. **Deploy the staging preview**
   ```bash
   npx firebase-tools hosting:channel:deploy staging-release --project msiatguide-staging --expires 14d
   ```

4. **Publish a fictional tour with a unique title and custom stop**
   - Sign in as a synthetic driver on the staging URL.
   - Create a title unique to this rehearsal and include one custom stop.
   - Save the draft, confirm it is private, then publish.
   - Copy the anonymous passenger link / QR.

5. **Anonymous checks (signed out, clean browser storage)**
   - Open the QR link; confirm the exact title and stop order.
   - Walk the map; confirm shared pin behaviour, both directions URLs, and Back.
   - Confirm private driver notes are **absent**.
   - Try an unknown code → "TOUR NOT FOUND", no silent fallback.
   - Reload and reopen the installed app; record offline behaviour separately.

6. **Physical Android pass** — give Felix the staging share URL. Install from Chrome, open the published link, check title/stops, gestures, external directions app, and reopening the installed app. Browser emulation is not acceptance.

7. **Ask Guide** — verify online and with the API blocked; confirm prepared notes are labelled, the two mosques stay separate in EN/ZH, provider cost is $0, and the shared ledger is intact. Keep paid Gemini disabled.

8. **Search directives** — confirm staging `noindex` is scoped to staging and that production will allow indexing of the public homepage. Tour codes and operator pages must not appear in the sitemap. Search directives do not replace access rules.

Record every pass, blocker, and the exact Hosting version + Cloud Run revision observed.

---

## 5. Production deployment (ONLY after section 3 is fully ticked)

```bash
npm run preflight:production
# verify the recorded dist hash matches the candidate and bundle targets msiatguide

# Deploy hosting only — rules are NOT part of this command
npx firebase-tools deploy --only hosting --project msiatguide
```

Do not merge or push to `main` without separate owner sign-off. Do not run a bare `firebase deploy`. Do not enable paid Gemini.

---

## 6. Post-release smoke checks

- Public homepage loads; sample tour starts; manual journey advances to Batu Caves.
- A fresh staging-only tour code returns "TOUR NOT FOUND" in production (data isolation).
- Guide-question sheet shows `Built-in guide notes (not live AI)` with zero calls to a missing `/api/ask`.
- Operator page loads without horizontal overflow; sign-in modal is fixed to viewport.
- Manifest loads with the China-red theme, four icons, and correct MIME types.
- `robots.txt` allows the homepage and references the sitemap; no staging `noindex`.
- Confirm the new Hosting version via the Firebase Hosting API and record it.

---

## 7. Rollback

If a smoke check fails, restore the previous Hosting content. Confirm the exact prior version at preflight; the last recorded one was `79e3496cd46d8498`.

```bash
npx firebase-tools hosting:clone msiatguide:<previous-version> msiatguide:live --project msiatguide
```

Rollback preview snapshot from the 9 Nov release:
`https://msiatguide--pre-release-20261109-uz73z0oc.web.app`

Roll back hosting first, then investigate; do not roll back Firestore rules or data without a separate decision and a verified backup.

---

## 8. Approval gate

> Production deployment requires Felix's explicit approval. This document is a plan, not an authorization. No deployment has been performed.
