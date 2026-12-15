# Contribution history

## Upstream game (Original FloodGame)

The Hydroinformatics Lab (IHI Lab) at Tulane University developed [FloodGame](https://github.com/uihilab/FloodGame). The baseline for this branch is [bdf22603e20b72e68a84da6166e2674cdd085112](https://github.com/uihilab/FloodGame/commit/bdf22603e20b72e68a84da6166e2674cdd085112). The README retains the upstream acknowledgements, NSF support statement, [paper](https://doi.org/10.1016/j.envsoft.2025.106418) and references.

Original upstream contributions: UI design and branding, 3D Three.js r116dev environment, six city maps (`GroundTiles.json`, `SurfaceTiles*.json`), 3D models/textures, camera/tile controls, weather/USGS telemetry helpers, risk display, flood-fill algorithm (threshold 55), structure/content damage and population accounting, mitigation prices, result reporting, rule-based Guide, city knowledge data, Python map script, Express gateway skeleton, PostgREST integration and `setup.sql`.

## Competition team

| Stage | Work |
| --- | --- |
| M0 investigation | Recorded baseline browser behavior, DOM/security issues, and deterministic hydrological benchmarks in `FloodGame-Audit/M0`. |
| M1 stabilization | Hardened HTTP asset allowlists and PostgreSQL/admin API access, removed external upstream telemetry/analytics, vendored offline dependencies, fixed purchase/refund/demolition accounting and Guide text, disabled unsupported mechanics, and added initial Node tests. |
| M2B numerical strategist & OpenVINO model | Extracted pure simulation engine (`backend/strategist/simulation.mjs`), candidate/pair feature pipeline (`candidates.mjs`, `features.mjs`), constrained optimizer (`optimizer.mjs`), compact neural surrogate (`ai/artifacts/strategist.xml`, `strategist.bin`, `model_meta.json`), and local CPU `openvino-node` inference (`inference.mjs`). |
| M2C live strategy integration | Connected `window.floodIntelligenceBridge` in `js/main_v33.js`, canonical snapshot validation/reconstruction (`validator.mjs`), persistent worker thread (`worker.mjs`, `service.js`), `POST /api/strategist/analyze`, collapsible Flood Intelligence panel (`js/floodIntelligence.js`, `css/floodIntelligence.css`), cyan tile highlights, simulator exposure overlay, Inspect workflow, and stale-state checks. |
| M3 Priority A release hardening | Upgraded vendored jQuery from `1.9.1` to `3.7.1`, replaced unsafe HTML injection sinks in `index.html` and `js/riverTelemetry.js` with safe DOM APIs, added bounded per-IP public rate limiting with strict `RENDER=true` proxy trust in `server.js`, mandated live-state parity `metrics` in `validator.mjs`, added Render Blueprint (`render.yaml`), and updated documentation. |
| M3 Priority B gameplay polish & comparison | Added gameplay modes (`Standard Play`, `Manual Challenge`, `Assisted Challenge`), optional mission objectives, `localStorage` completed-run comparison with strict scenario compatibility and `sessionStorage`/reload replay (`js/resultsComparison.js`), optional 8-stage context-sensitive tutorial (`js/tutorialManager.js`), responsive styles (`css/m3Features.css`), and M3 acceptance documentation. |

The competition work preserves the upstream six city maps, flood propagation equations, damage curves, and working mitigation prices without modification. No public hosting deployment or competition submission is claimed automatically.

## Distribution, licensing and unresolved asset status

The [root license](LICENSE) contains GNU GPL version 3. Upstream `package.json` and `package-lock.json` declare ISC. Both declarations remain in place; the competition team has not relicensed the upstream project. Clarify this license conflict and obtain redistribution clearance from the original maintainers before public redistribution. Preserve upstream authorship, copyright notices, and corresponding source.

**Unresolved asset redistribution permissions:** Original fonts, custom cursor (`css/fonts/`), city screenshots/map imagery (`css/img/`), and 3D `.obj`/`.mtl`/`.png` building models and textures (`models/`) have incomplete per-asset licensing and provenance evidence in this checkout. Permission to redistribute those upstream assets has **not** been independently verified; audit their provenance before public publication.

The vendored `libs/threejs` and `libs/camera-controls` libraries remain unchanged from upstream. Competition checkpoints updated/vendored only the following third-party browser libraries from clean npm packages with their license notices intact:

| Distribution | Included runtime files | License notice |
| --- | --- | --- |
| jquery 3.7.1 | `libs/jquery-3.7.1/jquery.min.js` | [MIT](libs/jquery-3.7.1/LICENSE.txt) |
| bulma 0.9.3 | `libs/bulma-0.9.3/css/bulma.min.css` | [MIT](libs/bulma-0.9.3/LICENSE) |
| @fortawesome/fontawesome-free 5.15.4 | `css/fontawesome.min.css`, `css/solid.min.css`, `webfonts/fa-solid-900.woff2` | [Font Awesome Free](libs/fontawesome-free-5.15.4/LICENSE.txt) (MIT code, SIL OFL 1.1 font, CC BY 4.0 icons) |

The original icon kit did not pin a version in the HTML; Font Awesome Free `5.15.4` solid covers all existing `fas` classes using the bundled WOFF2 font for modern browsers.
