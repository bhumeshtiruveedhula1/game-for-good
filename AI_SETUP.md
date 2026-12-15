# Running the FloodGame numerical strategist

Run from the repository root in PowerShell. `npm start` launches the game together with the integrated Flood Intelligence panel and `POST /api/strategist/analyze` worker endpoint (see [STRATEGIST_API.md](STRATEGIST_API.md) and [M2C_INTEGRATION_REPORT.md](M2C_INTEGRATION_REPORT.md)). Node 24.11.1, npm 11.7.0 and Python 3.11.9 on Windows were used for this run.

## Use the supplied model

```powershell
npm.cmd ci
npm.cmd ls openvino-node
node ai/check_inference.mjs
npm.cmd test
```

The optional native package is pinned to 2026.5.1. The inference check requires that package and reports CPU compilation, normalized parity with PyTorch and warmed tensor timings. The default optimizer (`Simulation Strategist — Recommended`) runs without it. When `openvino-node` is omitted (`npm ci --omit=optional`), the server and game continue operating normally and OpenVINO requests fall back cleanly to simulation-based recommendations (`OpenVINO unavailable — using simulation-based recommendations.`). The Node tests skip native parity when the package is absent and skip the database lifecycle when `TEST_DATABASE_URL` is unset. For the database test, initialize a disposable PostgreSQL database with `setup.sql` and set `TEST_DATABASE_URL` in the process environment. Never point tests at production. Set `STRATEGIST_TIMEOUT_MS` (default `30000`) to adjust the persistent worker computation timeout.

```powershell
node --input-type=module -e "import {loadSnapshot} from './backend/strategist/simulation.mjs'; import {recommend} from './backend/strategist/optimizer.mjs'; const s=loadSnapshot('des_moines'); console.log(JSON.stringify(await recommend(s,s.totalAvailableMoney,'protect_people'),null,2))"
```

The other objectives are `economic_efficiency` and `protect_infrastructure`. For an explicit model comparison, supply `{useModel:true}` as the fourth argument. The default uses additive shortlisting based on Cedar Rapids validation. The function accepts an already validated game snapshot and a finite remaining budget from zero through the available balance. A smaller cap preserves historical spend and reports the remaining amount within the cap.

`source`, `fallbackReason`, `counts`, `baseline` and `inference` describe the request. Each recommendation includes serializable actions, actual cost, benefit-cost ratio, its own source, optional model predictions and exact results. The `exact.outcome` fields are simulator results. Predictions may be fractional or signed. Only `applyActionToSnapshot` changes a supplied snapshot in the public single-action API. Pass it a clone when exploring changes. No recommendation is applied automatically.

## Rebuild data, weights and measurements

The model files are included in `ai/artifacts`. The generated `ai/data/pairs.jsonl` is ignored and is required for training, export verification and the benchmark. Regeneration overwrites generated outputs. Set up an isolated interpreter with the pinned packages or reuse the verified M2A environment below.

```powershell
py -3.11 -m venv ai\.venv
$py = ".\ai\.venv\Scripts\python.exe"
& $py -m pip install -r ai\requirements.txt
```

For the recorded run, the following local paths used the existing M2A OpenVINO environment and isolated PyTorch installation outside the repository.

```powershell
$py = "..\FloodGame-Audit\M2A\ov_env\Scripts\python.exe"
$env:PYTHONPATH = (Resolve-Path "..\FloodGame-Audit\M2B\torch_deps").Path
$env:PYTHONUTF8 = "1"
```

With either interpreter, run in order.

```powershell
node ai/generate_dataset.mjs
& $py ai/train.py
& $py ai/export_model.py
node ai/check_inference.mjs
node ai/benchmark.mjs
npm.cmd test
```

The export command checks the saved IR against the trained checkpoint on all 4,000 held-out examples. The Node check independently encodes 64 raw inputs and compares normalized outputs. Both enforce an absolute tolerance of 0.00001. The benchmark requires working CPU inference and fails if the neural run silently falls back. The CSV includes validation and test rows. Timings will vary.

## M1 startup and offline regression

```powershell
npm.cmd ci --omit=optional --no-audit
npm.cmd start
```

With the game on port 3005, run the existing offline Chromium test from a second terminal. In this workspace the audit scripts were copied to the sibling M2B audit folder with only output and browser profile paths redirected to keep M1 evidence intact. They require the original local Chromium installation.

```powershell
node ..\FloodGame-Audit\M2B\test_offline.mjs
```

Stop the server, restore the optional package and restart for the original WebGL smoke test.

```powershell
npm.cmd ci --no-audit
npm.cmd start
```

```powershell
node ..\FloodGame-Audit\M2B\cdp_smoke.mjs
```

The offline test blocks external traffic, selects Des Moines, checks the canvas and camera, buys a four-foot wall and advances through the results screen. M2C end-to-end browser verification scripts (`..\FloodGame-Audit\M2C\test_m2c_browser.mjs` and `test_m2c_missing_ov.mjs`) additionally verify all six maps, live state synchronization, deterministic and OpenVINO UI flows, tile highlighting, existing purchase integration, stale invalidation, and missing-OpenVINO fallback offline on localhost. Browser profiles, logs, local database files and credentials are outside the repository.
