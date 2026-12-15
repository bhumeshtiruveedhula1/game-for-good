# M2C Integration Report — Live Strategy Engine Integration

## 1. Summary and Baseline

Milestone 2C integrates the completed Milestone 2B numerical strategist and local OpenVINO CPU inference service into the playable FloodGame web application without altering flood physics, damage curves, mitigation costs, Three.js `r116dev`, or existing purchase validation.

- **M1 checkpoint:** `0da9f857cd3764db32e773c822c984453d262d75` (`competition/m1-stabilization`)
- **M2B checkpoint:** `a2b48d1c1a5e9a31fccf6b0b366e0907c3a7814b` (`competition/m2b-ai-engine`)
- **M2C branch:** `competition/m2c-gameplay-intelligence` (local only; not pushed or deployed)
- **Audit evidence directory:** `C:\Users\bhumeshjyothi\FloodGame-Audit\M2C`

## 2. Files Created and Modified

### Created
- [backend/strategist/validator.mjs](file:///c:/Users/bhumeshjyothi/FloodGame/backend/strategist/validator.mjs): Request validation, canonical snapshot caching/cloning, mutable overlay reconstruction, baseline metric parity checking (`$1` monetary tolerance), usefulness filtering, and explanation formatting.
- [backend/strategist/worker.mjs](file:///c:/Users/bhumeshjyothi/FloodGame/backend/strategist/worker.mjs): Persistent Node.js `worker_threads` worker executing `evaluatePool` and `recommendations` off the Express event loop while keeping OpenVINO compiled model state warm across requests.
- [backend/strategist/service.js](file:///c:/Users/bhumeshjyothi/FloodGame/backend/strategist/service.js): Single-flight worker lifecycle manager enforcing max 1 concurrent computation (`409 STRATEGIST_BUSY`), `STRATEGIST_TIMEOUT_MS` (default `30000` ms, `504 STRATEGIST_TIMEOUT`), clean termination/recreation on timeout or worker exit, and `unref()` when idle.
- [css/floodIntelligence.css](file:///c:/Users/bhumeshjyothi/FloodGame/css/floodIntelligence.css): Collapsible panel, recommendation card, exposure legend, diagnostics, and control-highlight styling matching the existing HUD theme.
- [js/floodIntelligence.js](file:///c:/Users/bhumeshjyothi/FloodGame/js/floodIntelligence.js): Flood Intelligence panel controller, spending-limit sync, async `/api/strategist/analyze` client, stale invalidation, partial pair checklist, Locate/Inspect dispatch, and exposure toggle.
- [test/integration.test.mjs](file:///c:/Users/bhumeshjyothi/FloodGame/test/integration.test.mjs): Targeted M2C unit, validation, API, worker timeout recovery, and missing-OpenVINO fallback tests.
- [STRATEGIST_API.md](file:///c:/Users/bhumeshjyothi/FloodGame/STRATEGIST_API.md), [M2C_REGRESSION_RESULTS.csv](file:///c:/Users/bhumeshjyothi/FloodGame/M2C_REGRESSION_RESULTS.csv), and this report.

### Modified
- [server.js](file:///c:/Users/bhumeshjyothi/FloodGame/server.js): Added `POST /api/strategist/analyze` with a `512kb` bounded JSON parser (`inflate: false`), safe JSON error handling without stack traces, and allowlisted `css/floodIntelligence.css` and `js/floodIntelligence.js` in `publicPaths`.
- [js/main_v33.js](file:///c:/Users/bhumeshjyothi/FloodGame/js/main_v33.js): Exposed `window.floodIntelligenceBridge`, added monotonic `gameStateRevision` + `floodgame:statechange` notifications across all purchases/refunds/demolition/map changes, separated `wireframe_4` geometry from `wireframe_3`, added cyan intervention highlight frames + `exposureSegments` + reversible individual building emissive tinting, and implemented `openMitigationControls(action)` without auto-purchasing.
- [js/aiTutor_v22.js](file:///c:/Users/bhumeshjyothi/FloodGame/js/aiTutor_v22.js): Closes Flood Intelligence when the rule-based Guide opens so right-hand panels never overlap.
- [index.html](file:///c:/Users/bhumeshjyothi/FloodGame/index.html): Added `floodIntelligence.css`, `floodIntelligence.js`, bottom HUD `INTEL` button, `#fi-toggle-btn`, and `#fi-panel` markup.
- [test/server.test.js](file:///c:/Users/bhumeshjyothi/FloodGame/test/server.test.js) and [package.json](file:///c:/Users/bhumeshjyothi/FloodGame/package.json): Verified public/private path boundaries for new M2C files and included `test/integration.test.mjs` in `npm test`.
- [README.md](file:///c:/Users/bhumeshjyothi/FloodGame/README.md) and [AI_SETUP.md](file:///c:/Users/bhumeshjyothi/FloodGame/AI_SETUP.md): Updated gameplay, API, and test documentation.

## 3. State Synchronization and Snapshot Reconstruction

`window.floodIntelligenceBridge` reads live closure state (`groundTiles`, `surfaceTiles`, `totalAvailableMoney`, `budgetGiven`, `expenses`, active `cityId`, `floodThreshold = 55`) without maintaining a second gameplay state.

1. **Compact mutable overlay:** Only tiles with non-default `floodWall` (`0..4`), `sandBag` (`0..3`), `elevateStructure` (`0..10`), `groundFloodInsurance`, `surfaceFloodInsurance`, or `demolished` are transmitted (`changedTiles`, max `2500`, unique coordinates).
2. **Canonical authority:** On the backend, `reconstructSnapshot` clones a cached `loadSnapshot(cityId)` (ensuring St. Bernard smoothing runs only once per canonical map) and applies only validated overlay changes.
3. **Unsupported live states:** If the player uses Add Structure, Change Tile, or Relocate Structure, `unsupportedChanges` is populated and rejected (`422 UNSUPPORTED_LIVE_STATE`) rather than analyzing an inaccurate city.
4. **Baseline parity gate:** Reconstructed `simulate(snapshot)` metrics are compared against live frontend metrics (`totalLoss` and `remainingBudget` within `$1`, exact integer match on `affectedPeople`, `affectedBuildings`, and `floodedCritical`). Any disagreement returns `409 STATE_MISMATCH`.
5. **Stale invalidation:** Every analysis request captures `stateRevision` and `stateFingerprint`. If the city state changes during computation, the arriving response is discarded with a warning banner; if state changes after rendering, existing cards and costs are cleared immediately. When Inspecting one half of a pair and purchasing it, a separate non-stale checklist notes that combined pair benefit is not yet established and guides Step 2.

## 4. Worker Architecture and Actual Runtime Measurements

`backend/strategist/service.js` manages one persistent worker (`backend/strategist/worker.mjs`) that reuses the compiled OpenVINO CPU model across requests.

Measured locally on clean `des_moines` (`$50,000,000` budget, `16,136` individual actions, `20,604` candidate pairs, `32` verified pairs, `16,169` exact simulations per request) against `POST /api/strategist/analyze` (`C:\Users\bhumeshjyothi\FloodGame-Audit\M2C\logs\m2c_api_measurements.json`):

| Engine | Objective | Actual Engine | Source | Inference (ms) | Worker Elapsed (ms) | HTTP Round-Trip (ms) | Top Recommendation |
|---|---|---|---|---:|---:|---:|---|
| `deterministic` | `protect_people` | `deterministic` | `deterministic_fallback` | — | 2854.2 | 2941.3 | `16-19-floodwall-04+17-18-sandbag-03` (`additive_verified`) |
| `deterministic` | `economic_efficiency` | `deterministic` | `deterministic_fallback` | — | 2749.7 | 2762.0 | `15-28-sandbag-01` (`exact_individual`) |
| `deterministic` | `protect_infrastructure` | `deterministic` | `deterministic_fallback` | — | 2703.5 | 2710.9 | `16-19-floodwall-04+17-18-floodwall-04` (`additive_verified`) |
| `openvino` | `protect_people` | `openvino` | `neural_verified` | 63.8 | 5116.8 | 5129.4 | `16-19-floodwall-04+17-18-sandbag-03` (`neural_verified`) |
| `openvino` | `economic_efficiency` | `openvino` | `neural_verified` | 38.7 | 2994.1 | 3008.6 | `15-28-sandbag-01` (`exact_individual`); `bestLearnedPair`: `22-31-sandbag-03+23-31-sandbag-03` |
| `openvino` | `protect_infrastructure` | `openvino` | `neural_verified` | 32.4 | 3036.0 | 3043.0 | `16-19-floodwall-04+17-18-floodwall-04` (`neural_verified`) |

- Note: In `openvino` + `economic_efficiency`, individual 1-ft sandbag actions (`15-28-sandbag-01` etc.) outrank evaluated pairs; those cards are accurately attributed to `Exact Simulation`, and the best verified learned pair (`22-31-sandbag-03+23-31-sandbag-03`) is displayed separately from the same evaluated pool.
- In `openvino` + `protect_people` on clean `des_moines`, rank #1 (`16-19-floodwall-04+17-18-sandbag-03`) cost `$103,720`, avoided `$1,178,000` modeled loss, and reduced affected population by `160` and flooded critical buildings by `2`; OpenVINO predicted `$1,178,027` avoided loss and `160.1` fewer exposed (`+$27` / `+0.06` error).

## 5. Verification Summary

- **Automated Node tests (`npm test` with isolated PostgreSQL 18):** `23` passed, `0` failed, `0` skipped (`test/server.test.js`, `test/simulation.test.mjs`, `test/strategist.test.mjs`, `test/integration.test.mjs`).
- **M2A/M2B interaction regression:** Verified `(8,18)+(7,19)` Des Moines 4-ft floodwall pair costs `$190,000`, avoids `$448,000` modeled loss, and reduces exposure by `60` people.
- **Headless Chromium CDP verification (`test_m2c_browser.mjs` & `test_m2c_missing_ov.mjs`):** All 18 acceptance checks passed offline on localhost with 0 uncaught exceptions and 0 console errors.
- **Screenshots & logs:** Stored under `C:\Users\bhumeshjyothi\FloodGame-Audit\M2C\screenshots\` (`01_original_gameplay.png` through `07_completed_simulation_results.png`) and `C:\Users\bhumeshjyothi\FloodGame-Audit\M2C\logs\`.

## 6. Remaining Limitations

- Only the six built-in cities and flood threshold `55` are supported; `baton_rouge` and custom generated maps are excluded.
- States modified by Add Structure, Change Tile, or Relocate Structure are rejected with an explanatory error instead of being silently approximated.
- One analysis runs at a time per server instance (`409` on concurrent requests).
- Local learned inference executes on CPU (`FP32` OpenVINO IR); GPU/NPU execution is neither used nor claimed.
- All modeled loss and exposure metrics come from FloodGame's simplified educational inundation model and are not validated for real-world emergency planning or engineering.
