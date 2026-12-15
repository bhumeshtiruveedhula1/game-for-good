# FloodGame deployment

Use a Node.js web service at the origin root with PostgreSQL. Static-only hosting cannot run `/api/strategist/analyze` or `/log`. Use Node `>=24` (declared in `package.json`, tested with Node `24.11.1` and npm `11.7.0`).

A Render-compatible Blueprint configuration is provided in [render.yaml](render.yaml) for one Node.js web service (`floodgame`) and one PostgreSQL database (`floodgame-db`).

| Service setting | Value |
| --- | --- |
| Working directory | Repository root |
| Build (hosted Node / Render) | `npm ci --omit=optional` |
| Build (local Intel OpenVINO demo) | `npm ci` |
| Start | `npm start` |
| Health check | `GET /health` returns HTTP `200` and `{"status":"ok"}` |
| Bind | `0.0.0.0` on platform `PORT`, default `3005` |
| Runtime environment variables | `NODE_ENV=production`, `ENABLE_CUSTOM_MAPS=false`, `DATABASE_URL`, `ADMIN_KEY` |

## Optional native OpenVINO runtime vs hosted fallback

- `openvino-node` (`2026.5.1`) is configured under `optionalDependencies` in `package.json`.
- For hosted environments where native OpenVINO packages may not install or execute, build with `npm ci --omit=optional`. The application starts normally, defaults to `Simulation Strategist — Recommended`, and handles explicit OpenVINO requests via an honest fallback (`OpenVINO unavailable — using simulation-based recommendations.`, labeled deterministic fallback, never mislabeled as OpenVINO inference).
- For local Intel demonstration, install with `npm ci` so `openvino-node` executes CPU inference natively in the persistent worker thread.

## Database and configuration

1. Provision a separate PostgreSQL database. Use a private connection or validated TLS per your provider. Keep the connection URI in the service's secret settings as `DATABASE_URL`. Use a dedicated runtime role with schema usage, `SELECT`, `INSERT`, `UPDATE` and `DELETE` on `public.ai_chat_logs` and sequence usage for its serial ID. Avoid database owner privileges in production.
2. Apply the existing `setup.sql` once with a migration account in the target database using the public schema. In the provider's SQL editor, execute that file's contents. Alternatively, set the standard psql connection variables (`PGHOST`, `PGPORT`, `PGUSER` and `PGDATABASE`) in a private terminal and run `psql -v ON_ERROR_STOP=1 -f setup.sql`. Supply the password at the prompt. Grant the runtime permissions above if a separate account created the objects.
3. Set a random, high-entropy `ADMIN_KEY` (Render Blueprint generates one automatically). Send it only from a trusted admin client over HTTPS as the `x-api-key` header. Empty or absent disables all log administration (`401`). Never put it in the browser. Set `PORT` only if the platform does not supply it.
4. Optional timeout control: `STRATEGIST_TIMEOUT_MS` defaults to `30000` ms per analysis request.
5. Reverse-proxy trust: `trust proxy` is disabled by default so arbitrary client `X-Forwarded-For` headers cannot bypass rate limits. Only when `RENDER=true` (automatically set on Render) does the server trust a single reverse proxy hop.
6. For an existing PostgREST deployment instead of direct PostgreSQL, leave `DATABASE_URL` empty, set `POSTGREST_URL` to your own API root and set `POSTGREST_JWT_SECRET` for the `floodgame_service` role. An empty JWT secret omits authorization. Direct PostgreSQL takes precedence. With neither URL set, the guide works locally and `POST /log` returns HTTP `200` with `logged: false`. No upstream logging or analytics service is used.
7. Keep secrets out of the repository, browser assets and logs. For local development, copy `.env.example` to `.env` if needed.

## Public deployment procedure (Render Blueprint or manual)

1. Ensure the target PostgreSQL instance has initialized `public.ai_chat_logs` from `setup.sql`.
2. Deploy via Render Blueprint (`render.yaml`) or manually configure the Node service with build command `npm ci --omit=optional`, start command `npm start`, and health check path `/health`.
3. Set `NODE_ENV=production`, `ENABLE_CUSTOM_MAPS=false`, private `DATABASE_URL`, and `ADMIN_KEY` in Render environment settings (secrets only).
4. After Render deploys and `/health` passes, run the public verification checks below before sharing the URL.

## Public API limits and release checks

- Bounded public per-IP rate limits protect server resources without blocking ordinary gameplay: `POST /api/strategist/analyze` allows `10` requests/minute with a `512kb` JSON cap, single active worker execution (`409 STRATEGIST_BUSY`), and `30s` timeout; `POST /log` allows `60` requests/minute (`16kb` JSON cap); admin log routes allow `120` requests/minute. Exceeding a limit returns HTTP `429` with `Retry-After`.
- Confirm the startup log says `Chat logging ready (PostgreSQL)`. The `/health` route monitors the web process cleanly even while the strategist worker computes or rate limits are hit.
- Run `npm test` (with `TEST_DATABASE_URL` pointed **only at a separate, initialized disposable test database**) and `npm audit` cleanly before deployment.
- Serve exclusively through HTTPS. Verify `/health` returns `200`, all six built-in cities load, walls/mitigations and **Finish** produce expected results, `POST /api/strategist/analyze` works (either OpenVINO or honest deterministic fallback), two `POST /log` calls return `201`, authenticated `GET /get-logs?session_id=...` reads and `DELETE /logs/:id` cleans up test rows, `401` is returned without `x-api-key`, `403` for `POST /generate-map`, and `404` for `/server.js` and `/package.json`.
- Custom map generation (`POST /generate-map`) remains disabled (`ENABLE_CUSTOM_MAPS=false`) in public builds. No Python environment is required on the host.
