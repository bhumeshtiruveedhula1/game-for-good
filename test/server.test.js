const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { once } = require("node:events");
const http = require("node:http");

const key = randomUUID();
const turn = { session_id: randomUUID(), location: "Des Moines, IA", role: "user", message: "What's the budget?" };

async function gateway(t, config = {}) {
    // Never inherit production credentials or use a developer's .env in tests.
    Object.assign(process.env, {
        DATABASE_URL: "", POSTGREST_URL: "", POSTGREST_JWT_SECRET: "", ADMIN_KEY: "",
        NODE_ENV: "production", ENABLE_CUSTOM_MAPS: "false", ...config
    });
    delete require.cache[require.resolve("../server")];
    const server = require("../server").listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server.close());
    return async (path, method = "GET", body, apiKey) => {
        const headers = { "Content-Type": "application/json" };
        if (apiKey !== undefined) headers["x-api-key"] = apiKey;
        return fetch("http://127.0.0.1:" + server.address().port + path, {
            method, headers, body: typeof body === "string" ? body : JSON.stringify(body)
        });
    };
}

test("public game files and liveness only", async t => {
    const call = await gateway(t);
    assert.deepEqual(await (await call("/health")).json(), { status: "ok" });
    for (const path of ["/", "/index.html", "/js/main_v33.js", "/js/floodIntelligence.js",
        "/js/resultsComparison.js", "/js/tutorialManager.js",
        "/css/floodIntelligence.css", "/css/m3Features.css", "/libs/jquery-3.7.1/jquery.min.js", "/libs/threejs/three.module.js",
        "/sources/maps/des_moines/GroundTiles.json", "/models/polyModels/Textures/SPB_City%20Hall.png"]) {
        assert.equal((await call(path)).status, 200, path);
    }
    for (const path of ["/.env", "/.env.example", "/.git/config", "/server.js", "/setup.sql", "/README.md",
        "/libs/jquery-1.9.1/jquery.min.js",
        "/js/config.js", "/js/config.example.js", "/sources/maps/map_generator.py", "/package.json",
        "/ai/data/pairs.jsonl", "/ai/artifacts/strategist.bin", "/backend/strategist/optimizer.mjs",
        "/backend/strategist/worker.mjs", "/backend/strategist/service.js", "/backend/strategist/validator.mjs",
        "/package-lock.json", "/node_modules/express/package.json", "/test/server.test.js",
        "/sources/maps/custom/meta.json", "/scratch/", "/js/%2e%2e%2fserver.js", "/%73erver.js"]) {
        assert.equal((await call(path)).status, 404, path);
    }
    assert.equal((await call("/generate-map", "POST", { location: "Test" }, key)).status, 403);
});

test("admin denies missing, blank and incorrect keys before touching a database", async t => {
    for (const configured of ["", "  ", key]) {
        const call = await gateway(t, { ADMIN_KEY: configured });
        for (const supplied of [undefined, "", randomUUID()]) {
            for (const [method, path] of [["GET", "/get-logs"], ["GET", "/logs/1"], ["PATCH", "/logs/1"], ["DELETE", "/logs/1"]]) {
                assert.equal((await call(path, method, undefined, supplied)).status, 401);
            }
        }
    }
});

test("bounded JSON, strict fields, disabled logging and safe errors", async t => {
    const call = await gateway(t, { ADMIN_KEY: key });
    for (const bad of ["{", [], {}, { ...turn, session_id: [] }, { ...turn, message: " " },
        { ...turn, message: "x".repeat(3001) }, { ...turn, role: "admin" }, { ...turn, id: 1 },
        { ...turn, location: 123 }, { ...turn, message: "\u0000" }]) {
        assert.equal((await call("/log", "POST", bad)).status, 400);
    }
    assert.equal((await call("/log", "POST", { ...turn, message: "x".repeat(17000) })).status, 413);
    assert.deepEqual(await (await call("/log", "POST", turn)).json(), { logged: false });
    for (const path of ["/logs/-1", "/logs/2147483648", "/logs/1e3", "/get-logs?session_id=a%26b",
        "/get-logs?session_id=a&session_id=b"]) assert.equal((await call(path, "GET", undefined, key)).status, 400);
    assert.equal((await call("/logs/1", "PATCH", { timestamp: "now" }, key)).status, 400);
    assert.equal((await call("/logs/1", "GET", undefined, key)).status, 503);
});

test("PostgREST adapter uses scoped filters and hides upstream errors", async t => {
    const requests = [];
    const mock = http.createServer((req, res) => {
        requests.push(req.url);
        if (req.method === "POST") { res.writeHead(500); return res.end("internal error detail"); }
        res.end("[]");
    }).listen(0, "127.0.0.1");
    await once(mock, "listening");
    t.after(() => mock.close());
    const call = await gateway(t, { ADMIN_KEY: key, POSTGREST_URL: "http://127.0.0.1:" + mock.address().port });
    assert.equal((await call("/get-logs?session_id=test", "GET", undefined, key)).status, 200);
    assert.match(requests[0], /session_id=eq\.test/);
    const response = await call("/log", "POST", turn);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "Logging unavailable" });
});

test("isolated PostgreSQL lifecycle", { skip: !process.env.TEST_DATABASE_URL }, async t => {
    const call = await gateway(t, { ADMIN_KEY: key, DATABASE_URL: process.env.TEST_DATABASE_URL });
    const created = await call("/log", "POST", turn);
    assert.equal(created.status, 201);
    const row = await created.json();
    assert.equal(row.session_id, turn.session_id);
    const path = "/logs/" + row.id;
    try {
        const rows = await (await call("/get-logs?session_id=" + turn.session_id, "GET", undefined, key)).json();
        assert.deepEqual(rows, [row]);
        assert.equal((await call(path, "PATCH", { message: "updated" }, key)).status, 200);
        assert.equal((await (await call(path, "GET", undefined, key)).json()).message, "updated");
    } finally {
        assert.equal((await call(path, "DELETE", undefined, key)).status, 200);
    }
    assert.equal((await call(path, "GET", undefined, key)).status, 404);
});

test("public /log rate limiting ignores spoofed X-Forwarded-For unless RENDER=true", async t => {
    const prevRender = process.env.RENDER;
    t.after(() => {
        if (prevRender === undefined) delete process.env.RENDER;
        else process.env.RENDER = prevRender;
    });

    const callDirect = await gateway(t, { RENDER: "" });
    const portDirect = await (async () => {
        // Test via direct fetch so we can vary X-Forwarded-For per request
        delete require.cache[require.resolve("../server")];
        Object.assign(process.env, {
            DATABASE_URL: "", POSTGREST_URL: "", POSTGREST_JWT_SECRET: "", ADMIN_KEY: "",
            NODE_ENV: "production", ENABLE_CUSTOM_MAPS: "false", RENDER: ""
        });
        const srv = require("../server").listen(0, "127.0.0.1");
        await once(srv, "listening");
        t.after(() => srv.close());
        return srv.address().port;
    })();
    void callDirect;

    for (let i = 0; i < 60; i++) {
        const res = await fetch("http://127.0.0.1:" + portDirect + "/log", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0." + (i + 1) },
            body: JSON.stringify(turn)
        });
        assert.equal(res.status, 200);
    }
    const blockedDirect = await fetch("http://127.0.0.1:" + portDirect + "/log", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "10.0.0.250" },
        body: JSON.stringify(turn)
    });
    assert.equal(blockedDirect.status, 429);
    const blockedJson = await blockedDirect.json();
    assert.equal(blockedJson.code, "RATE_LIMITED");
    assert.ok(blockedDirect.headers.get("retry-after"));
    assert.equal((await fetch("http://127.0.0.1:" + portDirect + "/health")).status, 200);

    // When RENDER=true, single proxy X-Forwarded-For isolates distinct clients
    delete require.cache[require.resolve("../server")];
    process.env.RENDER = "true";
    const srvRender = require("../server").listen(0, "127.0.0.1");
    await once(srvRender, "listening");
    t.after(() => srvRender.close());
    const portRender = srvRender.address().port;
    for (let i = 0; i < 60; i++) {
        const res = await fetch("http://127.0.0.1:" + portRender + "/log", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.1" },
            body: JSON.stringify(turn)
        });
        assert.equal(res.status, 200);
    }
    const blockedClientA = await fetch("http://127.0.0.1:" + portRender + "/log", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.1" },
        body: JSON.stringify(turn)
    });
    assert.equal(blockedClientA.status, 429);
    const allowedClientB = await fetch("http://127.0.0.1:" + portRender + "/log", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Forwarded-For": "198.51.100.2" },
        body: JSON.stringify(turn)
    });
    assert.equal(allowedClientB.status, 200);
});
