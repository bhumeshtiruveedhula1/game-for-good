# FloodGame M1 stabilization report

15 December 2026 · Competition release preparation · **Locally verified, public deployment unverified**

## Baseline and scope

The workspace was clean on master tracking origin/master at `bdf22603e20b72e68a84da6166e2674cdd085112`. Created `competition/m1-stabilization` at that commit. All work remains local and uncommitted. No remote push, public deployment, AI model, new scenario, map generation or competition submission took place.

Read the M0 baseline, architecture, flood simulation, GIS and advisor reports and both measurement CSVs in `C:\Users\bhumeshjyothi\FloodGame-Audit`. The M0 summary says 43 checks. Its CSV contains 46 IDs. [M1 regression results](M1_REGRESSION_RESULTS.csv) retain all 46 and add 11 checks. Of 57 rows, 47 passed, five describe intentional disablements, two have partial coverage, two remain open and one is unverified. The partial checks cover USGS and live PostgREST. The open items cover licensing and vendored jQuery.

External evidence is under `C:\Users\bhumeshjyothi\FloodGame-Audit\M1`. Paths in the CSV under logs and screenshots are relative to that folder. The original M0 evidence was left intact. The before subfolder contains an isolated replay of the upstream frontend on loopback, with analytics and upstream chat blocked. The gateway.json log is an intermediate reproduction of the industrial-placement error. The final browser logs are the run files, budget.json, postgres-browser.json and per-profile NDJSON traces.

## Release evidence

| Check | M0 | M1 |
| --- | --- | --- |
| npm application audit | 1 critical, 1 high, 1 moderate | 0 after compatible fix and clean install |
| Admin without configured key | Undefined equality bypass in source | 401 for GET list/detail, PATCH and DELETE. Empty, whitespace and wrong keys rejected |
| Private files | Repository static root | 17 denied test paths, plus manual HTTP checks against npm start |
| Map generation | Public shared-file writer | 403 by default. Hosted controls disabled |
| Chat writes | 30 HTTP 500 responses locally, Tulane fallback elsewhere | 30 local browser posts with logging off, no HTTP errors. Separate PostgreSQL run on 127.0.0.1 port 3116 stored and retrieved 15 questions and 15 replies, then verified removal |
| Database | PostgREST unavailable | PostgreSQL 18 with unchanged setup.sql. Direct insert, filtered list, detail, update, delete and subsequent 404 passed. PostgREST mock only |
| Browser dependencies | Blocked CDNs stopped launch | Local libraries. Independent vendor audit flags one moderate package with three XSS advisories |
| Offline Des Moines | Missing jQuery, no canvas | Intro, city, zoom 1 to 1.47536, $95,000 wall, local guide, 101 flood mesh updates in 11,431 ms, results visible |
| Browser errors | Shelter and wet level 4 exceptions, two initial 404s | 0 runtime exceptions, console errors or HTTP errors in 20 final profile traces. External USGS reads timed out or were deliberately blocked |
| Guide | Placeholder city briefing | Rule-based label, city-specific description, budget badge $50.0M to $49.9M. 15 answers in each browser logging mode |

The browser runs used the existing M0 Chromium 1243 installation and audit helpers. They drove the rendered menus, canvas, checkboxes, advisor, camera and Finish button. As in M0, automation positioned the camera at repeatable coordinates, selected values and inspected state through the existing debug getters. No simulation result or balance was injected. The first projected building click in the camera sweep missed. A subsequent click selected a commercial building, and targeted mitigation tests exercised building selection. The risk overlay was verified visually in 07_risk_overlay.png despite the helper's line counter returning zero. The only external request destination in the 20 traces was waterservices.usgs.gov. That service timed out on the live Des Moines test. A direct connectivity check also timed out. The HUD now reports unavailable data without synthesizing a live reading.

### Map checks

Times measure launch through the HUD and scene readiness check, including the audit's settle interval. Counts and safe populations match M0.

| City | M0 ms | M1 ms | Buildings | Water tiles | Safe residents |
| --- | ---: | ---: | ---: | ---: | ---: |
| Iowa City | 12,437 | 10,975 | 491 | 184 | 5,375 (45%) |
| Cedar Rapids | 11,354 | 11,301 | 446 | 191 | 9,685 (81%) |
| Des Moines | 11,635 | 11,616 | 472 | 208 | 11,890 (77%) |
| Davenport | 23,227 | 8,786 | 328 | 689 | 8,915 (88%) |
| Greenville | 8,190 | 7,746 | 295 | 700 | 2,831 (66%) |
| St. Bernard Parish | 17,125 | 7,023 | 303 | 700 | 2,415 (66%) |

The separate M0 retry script also passed Iowa City (11,596 ms), Davenport (8,873 ms) and St. Bernard (7,138 ms). Single-run timings vary with caching and machine load. DOMContentLoaded changed from 754 to 1,127 ms and loadEventEnd from 769 to 1,131 ms. Idle, moving and hurricane samples changed from 12.21, 9.74 and 13.40 FPS to 15.45, 15.86 and 16.03 FPS. Renderer heap use measured via CDP changed from 71.29 to 98.32 MB. The browser memory estimate changed from 584.28 to 611.25 MB. These samples do not establish a performance improvement. Rain and hurricane rendered 220 and 280 drops. Clear hid the rain canvas.

### Simulation and purchases

| Scenario | Spend | Total loss | Avoided | BCR | Affected people | Secured buildings | Critical flooded |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Des Moines A and repeat C, M0 and M1 | $0 | $49.6M | $0 | 0% | 3,460 | 0/110 | 45/246 |
| Des Moines B, M0 and M1 | $3,125,800 | $38.3M | $11.3M | 362% | 3,180 | 6/110 | 39/246 |
| Cedar Rapids, M0 and M1 | $0 | $39.6M | $0 | 0% | 2,275 | 0/65 | 49/211 |

All 16 M1 report values agreed between A and C. Shelter fields now display Unavailable. The critical metric counts flooded buildings among all buildings in the existing critical classification. Independent counting using the stored maps, four-neighbor reachability and recorded placements matched all four reports (critical.txt). The team did not change the flood level, equations, damage curves, rates, maps or the upstream omission of Wat from damage and critical counts. Flood FPS changed from 10.43 to 12.72 in A and 11.38 to 13.43 in B. The M0 script used a fixed 4.2 s wait and measured 4,690 and 4,436 ms. M1 allowed 13.5 s and recorded 13,748 and 13,668 ms. Those windows are not completion timings. The offline test separately counted the mesh updates.

To repeat B on Des Moines with Famous Disaster, use zero-based (row,column). Elevate (38,9), (41,8), (1,26), (2,26), (8,22) and (10,22) to 10 ft. Put 4 ft walls and insurance at (14,22), (4,21), (10,21), (14,21), (20,22) and a 4 ft wall alone at (4,20). The script's intended (5,21) click actually selected (4,20). The disabled shelter attempt spent nothing. Finish and compare the report. For A, C and Cedar Rapids, finish without purchases.

- Before editing gameplay, the archived frontend reproduced the negative balance of −$928,100, missing advisor description, missing shelter mesh, missing fourth floodproofing rate, $3,300 fallback sandbags and a $250 charge leaving Com2 in place. The source and M0 reports confirmed no capacity calculation or wet/dry damage effect.
- A valid $50 million hospital purchase at (5,19) left exactly $0 and a visible model. All 12 further attempted actions left the sampled balance, expenses, ground, surface records, mesh indices, instance-buffer versions, scene child IDs and defense keys unchanged. Checkbox and paint-mode overspending also failed at $49,090,000 and $49,594,750. A wall undo refunded $95,000. Defense height changes require undo before repurchase to prevent unpriced changes.
- Demolition now validates the selected tile and scene object, removes both model and building record, converts the ground to park and charges the displayed $250. The (10,10) Com2 model changed from present to absent and the surface record became 0. Relocation, zoning, elevation, insurance, sandbags and walls retained the tested prices.
- Shelters and both floodproofing actions are disabled in the competition UI. Sandbags offer only priced heights 1–3. The industrial and water treatment Add Structure paths lack the expected instanced placement meshes. Tree, road variants and parking lack Add Structure prices. Those unsupported purchases are blocked before clearing land. Existing map buildings and priced Change Tile road and grass options remain. No replacement rates or physical effects were invented.

## File inventory and Git summary

Tracked changes at this baseline total nine files, 570 insertions and 950 deletions by `git diff --stat`. This excludes the 15 new files listed below. No stage, commit or push was performed.

| Modified path | Change |
| --- | --- |
| README.md | Local setup, play instructions, costs, model limits, API and references |
| server.js | Public file allowlist, authentication, validation, database adapters, diagnostics, hosted binding and generator restrictions |
| package.json | Node engine and real node:test command |
| package-lock.json | Engine metadata and four compatible dependency updates |
| index.html | Local assets, unavailable controls, guide and city description, cost and report labels, loading and status messages |
| js/main_v33.js | Transaction checks, refunds, demolition, disabled effects, critical metric, loading failure and same-origin map request |
| js/aiTutor_v22.js | Same-origin logging, availability notice and corrected guidance |
| js/location_ai_knowledge.js | Remove recommendations for unavailable shelters |
| js/riverTelemetry.js | Bounded gauge wait and honest unavailable state |

New configuration, tests and documents are `.env.example`, `test/server.test.js`, `DEPLOYMENT_GUIDE.md`, `SECURITY_CHANGES.md`, `CONTRIBUTIONS.md`, `M1_REGRESSION_RESULTS.csv` and this `M1_STABILIZATION_REPORT.md`.

New redistributable files are `libs/jquery-1.9.1/jquery.min.js`, `libs/jquery-1.9.1/MIT-LICENSE.txt`, `libs/bulma-0.9.3/css/bulma.min.css`, `libs/bulma-0.9.3/LICENSE`, `libs/fontawesome-free-5.15.4/css/fontawesome.min.css`, `libs/fontawesome-free-5.15.4/css/solid.min.css`, `libs/fontawesome-free-5.15.4/webfonts/fa-solid-900.woff2` and `libs/fontawesome-free-5.15.4/LICENSE.txt`.

## Reproduction

The dependency remediation sequence on the clean branch was `npm.cmd audit`, `npm.cmd audit fix --dry-run`, `npm.cmd audit fix`, `npm.cmd audit`, `npm.cmd ls --depth=0` and `npm.cmd ci`. The first audit and dry run returned exit 1. The fix and subsequent checks returned 0. See [security changes](SECURITY_CHANGES.md) for versions, advisories and external destinations.

From the project root in PowerShell, use an empty test database with setup.sql applied and supply TEST_DATABASE_URL through the environment for the fifth test. Without it that case is explicitly skipped. The original placeholder test script was replaced.

```powershell
git status --short --branch
git rev-parse HEAD
git diff --stat
git diff --check
npm.cmd ci
npm.cmd audit
npm.cmd ls --depth=0
npm.cmd test
npm.cmd start
```

From a second PowerShell window in the project root on the audit machine, run the following. The scripts are external copies of the M0 helpers with separate output paths, extra telemetry, selection retries, longer simulation observation, offline checks and a zero-budget case. They require the same local Chromium installation. Replays refresh M1 evidence.

```powershell
$evidence = 'C:\Users\bhumeshjyothi\FloodGame-Audit\M1'
Invoke-RestMethod http://localhost:3005/health
foreach ($testName in 'menu_maps_camera_weather','remaining_3_maps','mitigation_and_experiments','remaining_edges','ai_advisor','offline','budget') {
    node "$evidence\test_$testName.mjs"
}
python "$evidence\critical.py"
# Only with an initialized isolated TEST_DATABASE_URL and port 3116 free
node "$evidence\test_database_browser.cjs"
```

For offline verification the audit blocks every non-loopback browser request before navigation. A running local Node server and prior npm installation are required. PostgreSQL tests used isolated loopback clusters with temporary credentials. They were stopped after testing. Logs, screenshots and test profiles are outside the repository.

## Remaining release gates

Review the jQuery advisories, original third-party asset permissions and GPLv3 versus ISC conflict. Verify live USGS access on the target network. PostgREST was tested using a mock. Configure the intended PostgreSQL service, HTTPS, request throttling and chat privacy controls, then run [deployment checks](DEPLOYMENT_GUIDE.md) against the real URL. Public hosting, a team GitHub release, video and Intel demonstration remain outside this local stabilization result. No claim of a competition-ready public deployment is made.
