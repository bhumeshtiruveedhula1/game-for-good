# Contribution history

## Upstream game

The Hydroinformatics Lab (IHI Lab) at Tulane University developed [FloodGame](https://github.com/uihilab/FloodGame). The baseline for this branch is [bdf22603e20b72e68a84da6166e2674cdd085112](https://github.com/uihilab/FloodGame/commit/bdf22603e20b72e68a84da6166e2674cdd085112). The README retains the upstream acknowledgements, NSF support statement, [paper](https://doi.org/10.1016/j.envsoft.2025.106418) and references.

The original game includes its design and branding, 3D environment, maps, models, controls, weather, telemetry, risk display, flood-fill algorithm, population and damage accounting, mitigation prices, reports, rule-based guide, city knowledge, map scripts, Express gateway, PostgREST integration and database schema. These are upstream contributions.

## Competition team

| Stage | Work |
| --- | --- |
| M0 investigation | Recorded the baseline, browser measurements and reproducible failures in the separate FloodGame-Audit directory. |
| M1 stabilization, 15 December 2026 | Hardened HTTP and database access, added a direct PostgreSQL path and tests, removed upstream application requests and analytics, packaged offline dependencies, corrected purchase validation, demolition, guide text and metric labels, and disabled unverified actions. Prepared deployment and regression documentation. |

M1 preserves the upstream maps, damage curves, flood propagation and working mitigation rates. It adds no inference model, Intel integration or new gameplay system. The release report records the exact files and tests. No public hosting or competition submission is claimed.

## Distribution and attribution

The [root license](LICENSE) contains GNU GPL version 3. Upstream package.json and package-lock.json declare ISC. Both declarations remain in place. The team has not relicensed the project. Clarify the conflict and redistribution rights with the original maintainers before publication. Preserve the upstream authorship, notices and corresponding source. The original fonts, cursor, map imagery and 3D models have incomplete per-asset licensing evidence in this checkout. Verify their provenance before distribution.

The existing Three.js and camera-controls libraries remain unchanged. M1 copied only the following redistributable files from the named npm distributions, retaining their notices. No proprietary kit was copied.

| Distribution | Included runtime files | License notice |
| --- | --- | --- |
| jquery 1.9.1 | jquery.min.js | [MIT](libs/jquery-1.9.1/MIT-LICENSE.txt) |
| bulma 0.9.3 | css/bulma.min.css | [MIT](libs/bulma-0.9.3/LICENSE) |
| @fortawesome/fontawesome-free 5.15.4 | css/fontawesome.min.css, css/solid.min.css, webfonts/fa-solid-900.woff2 | [Font Awesome Free](libs/fontawesome-free-5.15.4/LICENSE.txt), MIT for code and SIL OFL 1.1 for the font |

The original icon kit did not pin a version in the HTML. The Free 5.15.4 solid distribution supports the existing fas classes. The bundled WOFF2 font targets modern browsers.
