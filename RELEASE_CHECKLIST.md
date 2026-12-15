# FloodGame M3 Release Readiness Checklist

## 1. Priority A Release Blockers
- [x] Upgraded vendored jQuery `1.9.1` (`libs/jquery-1.9.1/`) to `3.7.1` (`libs/jquery-3.7.1/`) and verified `/libs/jquery-1.9.1/jquery.min.js` returns HTTP `404` while `/libs/jquery-3.7.1/jquery.min.js` returns HTTP `200`.
- [x] Replaced unsafe HTML injection sinks in [index.html](index.html) and [js/riverTelemetry.js](js/riverTelemetry.js) with `doc.importNode` and `textContent`.
- [x] `npm audit` reports `0 vulnerabilities` on the dependency tree (`jquery@3.7.1`, `bulma@0.9.3`, `@fortawesome/fontawesome-free@5.15.4` also audited at `0 vulnerabilities`).
- [x] Added bounded in-memory per-IP rate limiting in [server.js](server.js) (`10`/min `/api/strategist/analyze`, `60`/min `/log`, `120`/min admin log endpoints, `Retry-After` on `429`) while keeping `/health` unblocked.
- [x] Restricted `trust proxy` to `process.env.RENDER === "true" ? 1 : false` so spoofed `X-Forwarded-For` headers cannot bypass rate limits.
- [x] Required `state.metrics` in [backend/strategist/validator.mjs](backend/strategist/validator.mjs) (`400 MISSING_METRICS`) so clients cannot bypass live-state parity.
- [x] Added Render Blueprint [render.yaml](render.yaml) (`buildCommand: npm ci --omit=optional`, `startCommand: npm start`, `healthCheckPath: /health`) and documented environment/PostgreSQL setup in [DEPLOYMENT_GUIDE.md](DEPLOYMENT_GUIDE.md).
- [x] Cleaned up duplicate documentation sections and obsolete M1 checkout references in [README.md](README.md) and updated [CONTRIBUTIONS.md](CONTRIBUTIONS.md).

## 2. Priority B Strategy Comparison, Onboarding & Challenges
- [x] Added **Standard Play**, **Manual Challenge**, and **Assisted Challenge** gameplay modes; enforced UI and programmatic locks blocking Flood Intelligence and Guide during Manual Challenge.
- [x] Added optional **Mission Objectives** (`Protect the Community`, `Infrastructure Guardian`, `Smart Spending`) displayed before launch and evaluated with factual achieved outcomes.
- [x] Created [js/resultsComparison.js](js/resultsComparison.js) recording completed runs in `localStorage` (schema v1, max 20 runs, resilient to corrupted/missing storage), checking strict scenario/baseline compatibility, flagging spending differences honestly, rendering CSS comparison bars, and replaying via full-page reload + `sessionStorage`.
- [x] Created [js/tutorialManager.js](js/tutorialManager.js) providing optional 8-stage context-sensitive onboarding (omitting stages 5–7 in Manual Challenge), skippable anytime, replayable from HUD, and verified never to auto-purchase defenses.

## 3. Automated & Browser Verification
- [x] `npm.cmd test` with isolated PostgreSQL 18.3 (`run_pg_tests.mjs`): `25` passed, `0` failed, `0` skipped.
- [x] `test_m3_acceptance.mjs` (offline CDP Chromium at `1366×768` and `1920×1080`): all checked flows, 6 cities, M1/M2C benchmarks, comparison, incompatible exclusion, replay parity, tutorial, and local production startup (`PORT=3099`) passed with `0` console errors and `0` exceptions.
- [x] `test_m3_missing_ov.mjs`: missing `openvino-node` triggers honest fallback (`"OpenVINO unavailable — using simulation-based recommendations."` & `"OpenVINO Fallback (Simulation-Assisted)"`).
- [x] All 8 required screenshots captured and visually reviewed under `C:\Users\bhumeshjyothi\FloodGame-Audit\M3\screenshots\`.

## 4. Known Non-Technical / Governance Release Blockers (Before Public Redistribution)
- [ ] **Open upstream licensing conflict & third-party asset provenance:** As documented in [CONTRIBUTIONS.md](CONTRIBUTIONS.md), root [LICENSE](LICENSE) declares GNU GPL v3 while [package.json](package.json) declares ISC, and upstream fonts, cursor, map imagery (`css/img/`), and 3D `.obj`/`.mtl`/`.png` models (`models/`) lack complete per-asset provenance/redistribution clearance in this checkout. Obtain maintainer/legal clearance before public redistribution.
- [ ] **Manual Render/GitHub execution & live PostgreSQL smoke check:** Neither `git push` nor public hosting deployment has been run yet (by design). After pushing to the team's GitHub fork and deploying [render.yaml](render.yaml), run [setup.sql](setup.sql) against the provisioned Render PostgreSQL database and verify `/health` and two `POST /log` cycles over HTTPS.
