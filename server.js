require("dotenv").config({ quiet: true });
const express = require("express");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const { execFile } = require("node:child_process");
const path = require("node:path");
const fs = require("node:fs");
const { timingSafeEqual } = require("node:crypto");
const { createStrategistService, StrategistServiceError } = require("./backend/strategist/service");
const { validateAnalyzeRequest, StrategistValidationError } = require("./backend/strategist/validator.mjs");

const app = express();
app.disable("x-powered-by");
// Trust a single reverse proxy only when running under the documented Render hosting environment.
app.set("trust proxy", process.env.RENDER === "true" ? 1 : false);
const port = Number(process.env.PORT || 3005);
const adminKey = Buffer.from((process.env.ADMIN_KEY || "").trim());
const connectionString = process.env.DATABASE_URL?.trim();
const restUrl = process.env.POSTGREST_URL?.trim();
const jwtSecret = process.env.POSTGREST_JWT_SECRET?.trim();
const pool = connectionString ? new Pool({
    connectionString, max: 5, connectionTimeoutMillis: 5000, query_timeout: 8000
}) : null;
const mode = pool ? "PostgreSQL" : restUrl ? "PostgREST" : "disabled";
const json = express.json({ limit: "16kb", inflate: false });
const strategistJson = express.json({ limit: "512kb", inflate: false });
const strategistService = createStrategistService();
app.locals.strategistService = strategistService;

function createRateLimiter({ windowMs, max, maxKeys = 5000, message }) {
    const buckets = new Map();
    return function rateLimit(req, res, next) {
        const now = Date.now();
        const key = req.ip || req.socket?.remoteAddress || "unknown";
        let entry = buckets.get(key);
        if (!entry || now >= entry.resetAt) {
            if (!entry && buckets.size >= maxKeys) {
                for (const [k, v] of buckets) {
                    if (now >= v.resetAt) buckets.delete(k);
                }
                if (buckets.size >= maxKeys) {
                    const oldestKey = buckets.keys().next().value;
                    if (oldestKey !== undefined) buckets.delete(oldestKey);
                }
            }
            entry = { count: 0, resetAt: now + windowMs };
        } else {
            buckets.delete(key);
        }
        entry.count += 1;
        buckets.set(key, entry);
        const remaining = Math.max(0, max - entry.count);
        const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
        res.set("X-RateLimit-Limit", String(max));
        res.set("X-RateLimit-Remaining", String(remaining));
        if (entry.count > max) {
            res.set("Retry-After", String(retryAfterSeconds));
            return res.status(429).json({
                error: message,
                code: "RATE_LIMITED",
                retryAfterSeconds
            });
        }
        next();
    };
}

const strategistRateLimitMax = Math.max(1, Number(process.env.STRATEGIST_RATE_LIMIT_MAX || 10));
const logRateLimitMax = Math.max(1, Number(process.env.LOG_RATE_LIMIT_MAX || 60));
const strategistLimiter = createRateLimiter({
    windowMs: 60000,
    max: strategistRateLimitMax,
    maxKeys: 5000,
    message: "Too many strategy analysis requests. Please wait before retrying."
});
const logLimiter = createRateLimiter({
    windowMs: 60000,
    max: logRateLimitMax,
    maxKeys: 5000,
    message: "Too many chat log requests. Please wait before retrying."
});
const adminLimiter = createRateLimiter({
    windowMs: 60000,
    max: 120,
    maxKeys: 2000,
    message: "Too many administrative requests. Please wait before retrying."
});
app.locals.createRateLimiter = createRateLimiter;

function databaseWarning(err) {
    const reason = {
        "28P01": "authentication failed", "42P01": "run setup.sql",
        "42501": "insufficient privileges", "3D000": "unknown database",
        ECONNREFUSED: "connection refused", ENOTFOUND: "host not found",
        ETIMEDOUT: "connection timed out"
    }[err.code] || "check connection, TLS, credentials and schema";
    console.warn("Chat logging unavailable (" + mode + ") - " + reason);
}
pool?.on("error", databaseWarning);

async function rest(method, query, body) {
    const headers = { "Content-Type": "application/json", Prefer: "return=representation" };
    if (jwtSecret) {
        headers.Authorization = "Bearer " + jwt.sign({ role: "floodgame_service" }, jwtSecret, { expiresIn: "1h" });
    }
    const response = await fetch(restUrl.replace(/\/$/, "") + "/ai_chat_logs?" + new URLSearchParams(query), {
        method, headers, body: JSON.stringify(body), redirect: "error", signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) throw new Error("PostgREST unavailable");
    const rows = await response.json();
    if (!Array.isArray(rows)) throw new Error("Invalid PostgREST response");
    return rows;
}

async function logs(method, { id, session, body = {} } = {}) {
    if (!pool) {
        const query = id ? { id: "eq." + id } : {};
        if (method === "GET" && !id) {
            query.order = "timestamp.asc,id.asc";
            if (session) query.session_id = "eq." + session;
        }
        return rest(method, query, method === "PATCH" || method === "POST" ? body : undefined);
    }
    const { session_id, location, role, message } = body;
    switch (method) {
        case "POST":
            return (await pool.query(
                "INSERT INTO public.ai_chat_logs (session_id, location, role, message) VALUES ($1,$2,$3,$4) RETURNING *",
                [session_id, location, role, message])).rows;
        case "GET":
            if (id) return (await pool.query("SELECT * FROM public.ai_chat_logs WHERE id=$1", [id])).rows;
            return (await pool.query(
                "SELECT * FROM public.ai_chat_logs WHERE ($1::text IS NULL OR session_id=$1) ORDER BY timestamp,id",
                [session])).rows;
        case "PATCH":
            return (await pool.query(
                "UPDATE public.ai_chat_logs SET location=COALESCE($1,location), role=COALESCE($2,role), message=COALESCE($3,message) WHERE id=$4 RETURNING *",
                [location, role, message, id])).rows;
        case "DELETE":
            return (await pool.query("DELETE FROM public.ai_chat_logs WHERE id=$1 RETURNING id", [id])).rows;
    }
}

function admin(req, res, next) {
    res.set("Cache-Control", "no-store");
    const key = Buffer.from(req.get("x-api-key") || "");
    if (!adminKey.length || key.length !== adminKey.length || !timingSafeEqual(key, adminKey)) {
        return res.status(401).json({ error: "Unauthorized" });
    }
    next();
}

const sessionValid = value => typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
const textValid = (value, max) => typeof value === "string" && value.trim().length > 0 &&
    value.length <= max && !value.includes("\0") && value.isWellFormed();

function validBody(body, patch) {
    if (!body || typeof body !== "object" || Array.isArray(body)) return false;
    const fields = Object.keys(body);
    if (!fields.length || (!patch && !(sessionValid(body.session_id) && body.role && body.message))) return false;
    return fields.every(field => {
        switch (field) {
            case "session_id": return !patch && sessionValid(body.session_id);
            case "location": return textValid(body.location, 160);
            case "role": return ["user", "assistant"].includes(body.role);
            case "message": return textValid(body.message, 3000);
            default: return false;
        }
    });
}

async function handleLogs(req, res) {
    const id = req.params.id;
    const session = req.query.session_id;
    const invalid = () => res.status(400).json({ error: "Invalid chat request" });
    if (id !== undefined && (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647)) return invalid();
    if (Object.keys(req.query).some(k => k !== "session_id" || id || req.method !== "GET") ||
        (session !== undefined && !sessionValid(session))) return invalid();
    if (["POST", "PATCH"].includes(req.method) && !validBody(req.body, req.method === "PATCH")) return invalid();
    if (!pool && !restUrl) {
        return req.method === "POST" ? res.status(200).json({ logged: false }) :
            res.status(503).json({ error: "Logging disabled" });
    }
    try {
        const rows = await logs(req.method === "HEAD" ? "GET" : req.method, { id, session, body: req.body });
        if (req.method === "POST") return res.status(201).json(rows[0]);
        if (!id) return res.json(rows);
        if (!rows.length) return res.status(404).json({ error: "Log not found" });
        res.json(req.method === "DELETE" ? { deleted: true } : rows[0]);
    } catch (err) {
        databaseWarning(err);
        res.status(503).json({ error: "Logging unavailable" });
    }
}

app.get("/health", (req, res) => res.json({ status: "ok" }));
app.post("/api/strategist/analyze", strategistLimiter, strategistJson, async (req, res) => {
    try {
        validateAnalyzeRequest(req.body);
    } catch (err) {
        if (err instanceof StrategistValidationError) {
            return res.status(err.status).json({
                error: err.message,
                code: err.code,
                ...(err.details ? { details: err.details } : {})
            });
        }
        return res.status(400).json({ error: "Invalid strategy request", code: "INVALID_REQUEST" });
    }
    try {
        const result = await strategistService.analyze(req.body);
        res.json(result);
    } catch (err) {
        if (err instanceof StrategistServiceError) {
            return res.status(err.status).json({
                error: err.message,
                code: err.code,
                ...(err.details ? { details: err.details } : {})
            });
        }
        res.status(500).json({ error: "Strategy computation failed", code: "STRATEGIST_ERROR" });
    }
});
app.post("/log", logLimiter, json, handleLogs);
app.get("/get-logs", adminLimiter, admin, handleLogs);
app.get("/logs/:id", adminLimiter, admin, handleLogs);
app.patch("/logs/:id", adminLimiter, admin, json, handleLogs);
app.delete("/logs/:id", adminLimiter, admin, handleLogs);

// The generator writes shared files. Only allow explicit local development use.
const localMaps = process.env.NODE_ENV === "development" && process.env.ENABLE_CUSTOM_MAPS === "true";
let generating = false;
app.post("/generate-map", (req, res, next) => {
    if (!localMaps) return res.status(403).json({ error: "Custom maps unavailable in the hosted demo" });
    admin(req, res, next);
}, json, (req, res) => {
    const location = req.body?.location;
    if (!textValid(location, 120) || !/^[a-zA-Z0-9][a-zA-Z0-9 ,.-]*$/.test(location) ||
        Object.keys(req.body).length !== 1) return res.status(400).json({ error: "Invalid location" });
    if (generating) return res.status(409).json({ error: "Generator busy" });
    generating = true;
    const script = path.join(__dirname, "sources/maps/map_generator.py");
    execFile(process.platform === "win32" ? "python" : "python3", [script, "--location", location, "--name", "custom"],
        { cwd: __dirname, windowsHide: true, timeout: 300000 }, err => {
            generating = false;
            const read = name => JSON.parse(fs.readFileSync(path.join(__dirname, "sources/maps/custom", name)));
            try {
                if (err) throw err;
                res.json({ success: true, meta: read("meta.json"), ground: read("GroundTiles.json"),
                    surface: read("SurfaceTiles.json"), surface2: read("SurfaceTiles_v2.json") });
            } catch {
                res.status(500).json({ error: "Map generation failed" });
            }
        });
});

const publicPaths = [
    /^libs\/jquery-3\.7\.1\/jquery\.min\.js$/,
    /^libs\/bulma-0\.9\.3\/css\/bulma\.min\.css$/,
    /^libs\/fontawesome-free-5\.15\.4\/(?:css\/(?:fontawesome|solid)\.min\.css|webfonts\/fa-solid-900\.woff2)$/,
    /^index\.html$/,
    /^css\/(?:style|aiTutor|floodIntelligence|m3Features)\.css$/,
    /^css\/(?:img\/[\w-]+\.(?:png|jpg)|fonts\/[\w-]+\.(?:woff|cur))$/,
    /^js\/(?:main_v33|aiTutor_v22|createWorldData|loadModels|location_ai_knowledge|minimap|riverTelemetry|weather|floodIntelligence|resultsComparison|tutorialManager)\.js$/,
    /^libs\/(?:camera-controls|threejs(?:\/(?:core|math))?)\/[\w.-]+\.js$/,
    /^models\/(?:modelExternal|polyModels\/Models)\/[\w -]+\.(?:obj|mtl)$/,
    /^models\/polyModels\/Textures\/[\w -]+\.png$/,
    /^sources\/(?:FloodTiles|buildingMetaDict|mitigationMetaData(?:New)?)\.json$/,
    /^sources\/maps\/(?:iowa_city|cedar_rapids|des_moines|davenport|greenville|st_bernard)\/(?:GroundTiles|SurfaceTiles(?:_v2)?)\.json$/
];
app.get(/.*/, (req, res) => {
    const file = req.path === "/" ? "index.html" : decodeURIComponent(req.path.slice(1));
    if (!publicPaths.some(pattern => pattern.test(file))) return res.sendStatus(404);
    res.set("X-Content-Type-Options", "nosniff");
    res.sendFile(file, { root: __dirname, dotfiles: "deny" });
});

app.use((req, res) => res.sendStatus(404));
app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const code = err instanceof URIError ? 400 : [400, 404, 413, 415].includes(err.status) ? err.status : 500;
    res.status(code).json({ error: code === 500 ? "Server error" : "Request rejected" });
});

if (require.main === module) {
    app.listen(port, localMaps ? "127.0.0.1" : "0.0.0.0", async () => {
        console.log("FloodGame listening on port " + port);
        if (!pool && !restUrl) return console.log("Chat logging disabled (no database configured)");
        try {
            if (pool) await pool.query("SELECT id, session_id, location, role, message, timestamp FROM public.ai_chat_logs LIMIT 0");
            else await rest("GET", { select: "id", limit: "0" });
            console.log("Chat logging ready (" + mode + ")");
        } catch (err) {
            databaseWarning(err);
        }
    });
}
module.exports = app;
