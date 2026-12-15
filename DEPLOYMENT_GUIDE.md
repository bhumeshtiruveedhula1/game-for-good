# FloodGame deployment

Use a Node.js web service at the origin root with PostgreSQL. Static-only hosting cannot run the API. Use Node 24 or newer, tested with 24.11.1 and npm 11.7.0.

| Service setting | Value |
| --- | --- |
| Working directory | Repository root |
| Build | `npm ci` |
| Start | `npm start` |
| Health check | `GET /health` returns HTTP 200 and `{"status":"ok"}` |
| Bind | `0.0.0.0` on platform `PORT`, default 3005 |
| Runtime | `NODE_ENV=production`, `ENABLE_CUSTOM_MAPS=false` |

## Database and configuration

1. Provision a separate PostgreSQL database. Use a private connection or validated TLS per your provider. Keep the connection URI in the service's secret settings as `DATABASE_URL`. Use a dedicated runtime role with schema usage, SELECT, INSERT, UPDATE and DELETE on `public.ai_chat_logs` and sequence usage for its serial ID. Avoid database owner privileges in production.
2. Apply the existing `setup.sql` once with a migration account in the target database using the public schema. In the provider's SQL editor, execute that file's contents. Alternatively, set the standard psql connection variables (PGHOST, PGPORT, PGUSER and PGDATABASE) in a private terminal and run `psql -v ON_ERROR_STOP=1 -f setup.sql`. Supply the password at the prompt. Grant the runtime permissions above if a separate account created the objects.
3. Set a random, high-entropy `ADMIN_KEY` only if log management is needed. Send it only from a trusted admin client over HTTPS as the `x-api-key` header. Empty or absent disables all log administration. Never put it in the browser. Set PORT only if the platform doesn't supply it.
4. For an existing PostgREST deployment instead, leave DATABASE_URL empty, set POSTGREST_URL to your own API root and set POSTGREST_JWT_SECRET for the existing floodgame_service role. An empty JWT secret omits authorization. Keep PostgREST private and restrict anonymous access. Direct PostgreSQL takes precedence. With neither URL set, the guide works locally and POST /log returns HTTP 200 with `logged` false. No remote service is selected automatically.
5. Keep secrets out of the repository, browser assets and logs. For local development, copy .env.example to .env if needed. For hosting, use the platform's environment settings. Restart after configuration changes.

## Release checks

- Confirm the startup log says “Chat logging ready (PostgreSQL)”. The health route checks the web process only. For database errors check the database host, verified TLS chain, credentials, schema and role grants. A configured but failing backend returns 503 for valid log requests. The guide remains usable.
- Use `npm test` for HTTP and mocked PostgREST checks. Set TEST_DATABASE_URL **only to a separate, initialized test database** to include the PostgreSQL lifecycle test. The test inserts a unique record and deletes it. Do not use production data.
- Serve through HTTPS. Keep /log on the same origin without redirects, limit request rates at the service edge and restrict admin paths to trusted operators. Players' chat text, session ID, city, role and timestamp can be stored. Establish notice, access and retention rules before public use.
- After deployment check the actual public URL and /health. Load all six cities, try a wall, run Finish and inspect the results. Ask the guide a test question, confirm two same-origin POSTs return 201 and verify the isolated session through authenticated GET /get-logs?session_id=... . Remove test records using authenticated DELETE /logs/:id. Verify 401 without a key, 403 for POST /generate-map and 404 for /server.js. Check the browser network panel for failed asset requests and unexpected origins.
- No Python installation is needed for the six cities. The hosted UI disables custom maps. The preserved generator writes shared files and uses external GIS services with insecure TLS settings. Never enable it on a hosted service. Its API requires development mode, explicit opt-in, loopback binding and admin authentication. The competition UI stays disabled. No map generation is part of the deployment procedure.
