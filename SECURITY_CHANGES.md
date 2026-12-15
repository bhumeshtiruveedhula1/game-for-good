# M1 security changes

## Trust boundaries

- The static handler accepts only the game entry point, approved styles and scripts, game library paths, model/texture formats, four shared JSON files and three named tile files per built-in city. The project root is no longer an Express static directory. Request paths are decoded before allowlist checks. Missing or malformed paths return generic errors. The server omits global CORS and the Express signature.
- Administrative routes require a configured, trimmed, nonempty ADMIN_KEY and a matching x-api-key. Equal-length values use a constant-time comparison. Authentication runs before PATCH body processing. Private responses carry no-store. No master key, database URI or JWT is sent to the frontend.
- Log bodies must be JSON objects. The parser rejects compression and limits requests to 16 KiB. Session IDs contain 1–128 ASCII letters, digits, underscores or hyphens. Locations are optional nonblank strings up to 160 UTF-16 units. Messages must be nonblank and at most 3,000 units. Roles are user or assistant. Extra fields are rejected. PATCH permits only location, role and message. IDs are positive signed 32-bit integers. Only the list route accepts the optional session_id filter.
- Direct SQL fixes table and column names and binds values through pg. The existing SERIAL schema and index are unchanged. PostgREST filters are encoded and requests use timeouts and reject redirects. Connection failures return generic errors with limited server diagnostics. GET /health checks process availability independently of logging.
- POST /generate-map is denied by default, including production with the opt-in flag. Development opt-in requires both NODE_ENV=development and ENABLE_CUSTOM_MAPS=true, loopback binding and admin authentication. The generator uses execFile arguments, a 120-character location limit, one operation per process and a five-minute timeout. Public responses omit stderr. The Python code remains unmodified, including its insecure TLS setting and shared output files. Do not expose this opt-in through a proxy.

## Network inventory

The guide and generator use /log and /generate-map with same-origin fetch mode and redirects disabled. The deployment does not request the upstream analytics tag, Font Awesome kit or third-party library CDNs. The guide renders user messages as text. Its answers are generated locally even when the log service is down.

| Destination | When used |
| --- | --- |
| waterservices.usgs.gov | Optional browser gauge readings. Failed requests show an unavailable notice instead of synthetic live values. |
| hydroinformatics.uiowa.edu | Existing user-initiated help and credit links. |
| maps.googleapis.com | Optional Static Maps and JavaScript code remains in the source. The competition server excludes js/config.js and ships no Google key. Local preview images and radar are the default. |
| nominatim.openstreetmap.org | Dormant city search and optional Python geocoding. Custom inputs are disabled. |
| api.opentopodata.org, overpass.openstreetmap.fr, overpass.kumi.systems, lz4.overpass-api.de, overpass-api.de | Development Python GIS pipeline only. The separate historical scripts also reference api.open-elevation.com. |
| Operator-provided database or PostgREST host | Server-side only, optional locally. No upstream database defaults. |
| npm registry | Install and audit time only. Bundled local libraries require no runtime download. |

## Dependency evidence

The initial npm audit and dry run reported three vulnerable packages. The compatible fix changed only the following locked dependencies. No force option was used.

| Package | Before | After | Initial severity |
| --- | --- | --- | --- |
| body-parser | 2.3.0 | 2.4.0 | High |
| proxy-addr | 2.0.7 | 2.0.8 | Critical |
| qs | 6.15.3 | 6.17.2 | Moderate |
| content-type under body-parser | 2.0.0 | 2.1.0 | Transitive update |

The final application lockfile audit reported **zero** vulnerabilities. The five direct packages stayed at cors 2.8.6, dotenv 17.4.2, express 5.2.1, jsonwebtoken 9.0.3 and pg 8.23.0. The old cors dependency is unused.

**Browser library exception.** The application lockfile does not cover static vendor files. A separate temporary npm lockfile for jquery 1.9.1, bulma 0.9.3 and @fortawesome/fontawesome-free 5.15.4 reported **one moderate vulnerable package**, jQuery, with three XSS advisories [GHSA-rmxg-73gg-4p98](https://github.com/advisories/GHSA-rmxg-73gg-4p98), [GHSA-6c3j-c64m-qhgq](https://github.com/advisories/GHSA-6c3j-c64m-qhgq) and [GHSA-jpcq-cgw6-v4j6](https://github.com/advisories/GHSA-jpcq-cgw6-v4j6). The proposed fix required a major upgrade outside M1. Game calls use fixed selectors, hover, visibility and sizing. Avoid feeding untrusted HTML to jQuery. Review replacing or upgrading it separately before release. No claim of complete dependency coverage is made for other pre-existing bundled assets.

## Operational limits

The public log writer accepts anonymous submissions. Clients can supply either role. Do not treat stored messages as authenticated evidence. Configure HTTPS, edge throttling, database quotas, restricted admin access and a retention policy. The list API can return all rows. Limit access and use the session filter. Rotate secrets through the hosting environment. Keep production credentials out of local tests and the browser.
