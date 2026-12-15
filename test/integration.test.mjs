import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

import {
  loadSnapshot,
  cloneSnapshot,
  simulate,
  applyActionToSnapshot,
  getInsuranceCost,
  loadMetadata,
} from "../backend/strategist/simulation.mjs";
import {
  validateAnalyzeRequest,
  reconstructSnapshot,
  StrategistValidationError,
} from "../backend/strategist/validator.mjs";

const require = createRequire(import.meta.url);
const { createStrategistService, StrategistServiceError } = require("../backend/strategist/service");

let hasBinding = true;
try {
  require.resolve("openvino-node");
} catch {
  hasBinding = false;
}

function makeCleanPayload(cityId = "des_moines", overrides = {}) {
  const snap = loadSnapshot(cityId);
  const base = simulate(snap);
  const stateRevision = overrides.stateRevision ?? 1;
  return {
    cityId,
    stateRevision,
    objective: "protect_people",
    engine: "deterministic",
    spendingCap: snap.totalAvailableMoney,
    state: {
      floodThreshold: 55,
      budgetGiven: 50000000,
      remainingBudget: snap.totalAvailableMoney,
      expenses: 0,
      stateRevision,
      scenario: {
        cityId,
        scenarioMode: "live",
        weatherPreset: "clear",
        floodThreshold: 55,
        isCustomMap: false,
      },
      metrics: {
        totalLoss: base.totalLoss,
        affectedPeople: base.affectedPeople,
        affectedBuildings: base.affectedBuildings,
        floodedCritical: base.floodedCritical,
        remainingBudget: base.remainingBudget,
      },
      changedTiles: [],
      unsupportedChanges: [],
    },
    ...overrides,
  };
}

async function startTestServer(t) {
  Object.assign(process.env, {
    DATABASE_URL: "",
    POSTGREST_URL: "",
    POSTGREST_JWT_SECRET: "",
    ADMIN_KEY: "",
    NODE_ENV: "production",
    ENABLE_CUSTOM_MAPS: "false",
  });
  delete require.cache[require.resolve("../server")];
  const app = require("../server");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(async () => {
    await app.locals.strategistService.shutdown();
    await new Promise(resolve => server.close(resolve));
  });
  const baseUrl = "http://127.0.0.1:" + server.address().port;
  return {
    app,
    baseUrl,
    postAnalyze: (body, rawBody) =>
      fetch(baseUrl + "/api/strategist/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: rawBody !== undefined ? rawBody : JSON.stringify(body),
      }),
    getHealth: () => fetch(baseUrl + "/health"),
  };
}

test("valid state reconstruction preserves walls, sandbags, elevation, insurance, demolition, and budget", () => {
  const meta = loadMetadata();
  const expected = loadSnapshot("des_moines");
  const changedTiles = [];

  // 1. Floodwall at (5, 19) level 4
  const fwRes = applyActionToSnapshot(expected, { type: "floodwall", row: 5, column: 19, level: 4 });
  assert.equal(fwRes.ok, true);
  changedTiles.push({
    row: 5,
    column: 19,
    floodWall: 4,
    sandBag: 0,
    elevateStructure: 0,
    groundFloodInsurance: false,
    surfaceFloodInsurance: false,
    demolished: false,
  });

  // 2. Find an existing building for elevation + insurance, and another for sandbag, and another for demolition
  let b1 = null;
  let b2 = null;
  let b3 = null;
  for (let r = 0; r < 50; r++) {
    for (let c = 0; c < 50; c++) {
      if (r === 5 && c === 19) continue;
      const s = expected.surfaceTiles[r][c];
      if (!s || s === 0) continue;
      if (!b1) b1 = { r, c, type: s.type };
      else if (!b2) b2 = { r, c, type: s.type };
      else if (!b3) b3 = { r, c, type: s.type };
    }
    if (b1 && b2 && b3) break;
  }

  const elevRes = applyActionToSnapshot(expected, { type: "elevate", row: b1.r, column: b1.c, level: 5 });
  assert.equal(elevRes.ok, true);
  const insCost = getInsuranceCost(b1.type, meta);
  expected.surfaceTiles[b1.r][b1.c].floodInsurance = true;
  expected.groundTiles[b1.r][b1.c].floodInsurance = true;
  expected.expenses += insCost;
  expected.totalAvailableMoney -= insCost;
  changedTiles.push({
    row: b1.r,
    column: b1.c,
    floodWall: 0,
    sandBag: 0,
    elevateStructure: 5,
    groundFloodInsurance: true,
    surfaceFloodInsurance: true,
    demolished: false,
  });

  const sbRes = applyActionToSnapshot(expected, { type: "sandbag", row: b2.r, column: b2.c, level: 3 });
  assert.equal(sbRes.ok, true);
  changedTiles.push({
    row: b2.r,
    column: b2.c,
    floodWall: 0,
    sandBag: 3,
    elevateStructure: 0,
    groundFloodInsurance: false,
    surfaceFloodInsurance: false,
    demolished: false,
  });

  // Demolish b3 ($250)
  expected.surfaceTiles[b3.r][b3.c] = 0;
  expected.groundTiles[b3.r][b3.c].floodWall = 0;
  expected.groundTiles[b3.r][b3.c].floodInsurance = false;
  expected.expenses += 250;
  expected.totalAvailableMoney -= 250;
  changedTiles.push({
    row: b3.r,
    column: b3.c,
    floodWall: 0,
    sandBag: 0,
    elevateStructure: 0,
    groundFloodInsurance: false,
    surfaceFloodInsurance: false,
    demolished: true,
  });

  const expectedSim = simulate(expected);
  const payload = {
    cityId: "des_moines",
    stateRevision: 4,
    objective: "protect_people",
    engine: "deterministic",
    spendingCap: 1000000,
    state: {
      floodThreshold: 55,
      budgetGiven: 50000000,
      remainingBudget: expected.totalAvailableMoney,
      expenses: expected.expenses,
      changedTiles,
      metrics: {
        totalLoss: expectedSim.totalLoss,
        affectedPeople: expectedSim.affectedPeople,
        affectedBuildings: expectedSim.affectedBuildings,
        floodedCritical: expectedSim.floodedCritical,
        remainingBudget: expectedSim.remainingBudget,
      },
    },
  };

  const validated = validateAnalyzeRequest(payload);
  const { snapshot, baselineResult } = reconstructSnapshot(validated);
  assert.equal(snapshot.totalAvailableMoney, expected.totalAvailableMoney);
  assert.equal(snapshot.expenses, expected.expenses);
  assert.equal(snapshot.groundTiles[5][19].floodWall, 4);
  assert.equal(snapshot.surfaceTiles[b1.r][b1.c].elevateStructure, 5);
  assert.equal(snapshot.surfaceTiles[b1.r][b1.c].floodInsurance, true);
  assert.equal(snapshot.surfaceTiles[b2.r][b2.c].sandBag, 3);
  assert.equal(snapshot.surfaceTiles[b3.r][b3.c], 0);
  assert.equal(baselineResult.totalLoss, expectedSim.totalLoss);
  assert.equal(baselineResult.affectedPeople, expectedSim.affectedPeople);
  assert.equal(baselineResult.affectedBuildings, expectedSim.affectedBuildings);
  assert.equal(baselineResult.floodedCritical, expectedSim.floodedCritical);
});

test("St. Bernard reconstruction does not smooth terrain twice", () => {
  const payload = makeCleanPayload("st_bernard");
  const validated = validateAnalyzeRequest(payload);
  const { snapshot, baselineResult } = reconstructSnapshot(validated);
  const canonical = loadSnapshot("st_bernard");
  const canonicalSim = simulate(canonical);
  assert.equal(snapshot.groundTiles[0][0].elevation, canonical.groundTiles[0][0].elevation);
  assert.equal(baselineResult.totalLoss, canonicalSim.totalLoss);
  assert.equal(baselineResult.affectedPeople, canonicalSim.affectedPeople);
});

test("validator rejects invalid cities, coordinates, levels, duplicates, malformed state, unknown fields, and caps", () => {
  const valid = makeCleanPayload("des_moines");

  const expectRejected = (mutator, expectedCode) => {
    const candidate = structuredClone(valid);
    mutator(candidate);
    assert.throws(
      () => reconstructSnapshot(validateAnalyzeRequest(candidate)),
      err => err instanceof StrategistValidationError && (!expectedCode || err.code === expectedCode)
    );
  };

  // Invalid city IDs
  expectRejected(p => { p.cityId = "baton_rouge"; }, "INVALID_CITY");
  expectRejected(p => { p.cityId = "../des_moines"; }, "INVALID_CITY");
  expectRejected(p => { p.cityId = "custom"; }, "INVALID_CITY");

  // Invalid coordinates
  expectRejected(p => { p.state.changedTiles = [{ row: -1, column: 0, floodWall: 1 }]; }, "OUT_OF_RANGE");
  expectRejected(p => { p.state.changedTiles = [{ row: 50, column: 0, floodWall: 1 }]; }, "OUT_OF_RANGE");
  expectRejected(p => { p.state.changedTiles = [{ row: 1.5, column: 2, floodWall: 1 }]; }, "OUT_OF_RANGE");
  expectRejected(p => { p.state.changedTiles = [{ row: 1, column: "2", floodWall: 1 }]; }, "OUT_OF_RANGE");

  // Unsupported mitigation levels
  expectRejected(p => { p.state.changedTiles = [{ row: 5, column: 19, floodWall: 5 }]; }, "OUT_OF_RANGE");
  expectRejected(p => { p.state.changedTiles = [{ row: 5, column: 19, floodWall: -1 }]; }, "OUT_OF_RANGE");
  expectRejected(p => { p.state.changedTiles = [{ row: 5, column: 19, sandBag: 4 }]; }, "OUT_OF_RANGE");
  expectRejected(p => { p.state.changedTiles = [{ row: 5, column: 19, elevateStructure: 11 }]; }, "OUT_OF_RANGE");

  // Duplicate entries
  expectRejected(p => {
    p.state.changedTiles = [
      { row: 5, column: 19, floodWall: 1 },
      { row: 5, column: 19, floodWall: 2 },
    ];
  }, "DUPLICATE_TILE");

  // Malformed state / unknown properties / disallowed overrides
  assert.throws(() => validateAnalyzeRequest([]), StrategistValidationError);
  assert.throws(() => validateAnalyzeRequest(null), StrategistValidationError);
  expectRejected(p => { p.modelPath = "/tmp/evil.xml"; }, "UNKNOWN_PROPERTY");
  expectRejected(p => { p.state.floodThreshold = 60; }, "UNSUPPORTED_THRESHOLD");
  expectRejected(p => { p.state.changedTiles = [{ row: 5, column: 19, elevation: 99 }]; }, "UNKNOWN_PROPERTY");
  expectRejected(p => { p.state.changedTiles = [{ row: 5, column: 19, cost: 1 }]; }, "UNKNOWN_PROPERTY");
  expectRejected(p => { p.state.changedTiles = [{ row: 5, column: 19, groundFloodInsurance: "yes" }]; }, "INVALID_INSURANCE");
  expectRejected(p => { p.state.unsupportedChanges = [{ action: "add_structure", row: 1, column: 1 }]; }, "UNSUPPORTED_LIVE_STATE");
  expectRejected(p => { p.state.scenario.isCustomMap = true; }, "UNSUPPORTED_CUSTOM_MAP");

  // Invalid spending caps
  expectRejected(p => { p.spendingCap = -1; }, "INVALID_SPENDING_CAP");
  expectRejected(p => { p.spendingCap = 50000001; }, "INVALID_SPENDING_CAP");
  expectRejected(p => { p.spendingCap = "1000"; }, "INVALID_NUMBER");
  expectRejected(p => { p.spendingCap = NaN; }, "INVALID_NUMBER");

  // State mismatch and missing live metrics rejection
  expectRejected(p => { delete p.state.metrics; }, "MISSING_METRICS");
  expectRejected(p => { p.state.metrics.totalLoss += 1000; }, "STATE_MISMATCH");
  expectRejected(p => { p.state.metrics.affectedPeople += 5; }, "STATE_MISMATCH");
  expectRejected(p => { p.state.metrics.affectedBuildings += 1; }, "STATE_MISMATCH");
  expectRejected(p => { p.state.metrics.floodedCritical += 1; }, "STATE_MISMATCH");
  expectRejected(p => { p.state.metrics.remainingBudget -= 100; }, "STATE_MISMATCH");
});

test("recommendation endpoint executes deterministic analysis, preserves budget/health, and rejects concurrent requests", async t => {
  const { baseUrl, postAnalyze, getHealth } = await startTestServer(t);
  const payload = makeCleanPayload("des_moines", {
    objective: "protect_people",
    engine: "deterministic",
    spendingCap: 200000,
    stateRevision: 7,
  });

  const inFlight = postAnalyze(payload);
  await new Promise(resolve => setTimeout(resolve, 120));

  const health = await getHealth();
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });

  const busy = await postAnalyze(payload);
  assert.equal(busy.status, 409);
  const busyJson = await busy.json();
  assert.equal(busyJson.code, "STRATEGIST_BUSY");

  const res = await inFlight;
  assert.equal(res.status, 200);
  const data = await res.json();

  assert.equal(data.stateRevision, 7);
  assert.equal(data.cityId, "des_moines");
  assert.equal(data.requestedEngine, "deterministic");
  assert.equal(data.actualEngine, "deterministic");
  assert.equal(data.source, "deterministic_fallback");
  assert.equal(data.fallbackReason, "validation_quality");
  assert.equal(data.inference, null);
  assert.equal(data.spendingCap, 200000);
  assert.equal(data.baseline.totalLoss, 49647250);
  assert.equal(data.baseline.affectedPeople, 3460);
  assert.ok(data.recommendations.length > 0 && data.recommendations.length <= 5);

  for (const rec of data.recommendations) {
    assert.ok(rec.incrementalCost <= 200000);
    assert.ok(rec.exact.avoidedDamage > 0 || rec.exact.reducedPopulationExposure > 0 || rec.exact.reducedFloodedCritical > 0);
    assert.notEqual(rec.source, "neural_verified");
    assert.equal(rec.modelPrediction, null);
  }

  // Zero spending cap produces empty filtered state without failing
  const zeroCap = makeCleanPayload("des_moines", { spendingCap: 0, stateRevision: 8 });
  const zeroRes = await postAnalyze(zeroCap);
  assert.equal(zeroRes.status, 200);
  const zeroJson = await zeroRes.json();
  assert.deepEqual(zeroJson.recommendations, []);
  assert.equal(zeroJson.counts.exactSimulations, 1);

  // > 2500 changed tiles rejected at validation (400), > 512kb rejected by body limit (413)
  const overTiles = makeCleanPayload("des_moines", { stateRevision: 9 });
  overTiles.state.changedTiles = new Array(2501).fill({ row: 0, column: 0, floodWall: 1 });
  const overTilesRes = await postAnalyze(overTiles);
  assert.equal(overTilesRes.status, 400);
  assert.equal((await overTilesRes.json()).code, "TOO_MANY_TILES");

  const huge = JSON.stringify({
    ...payload,
    state: { ...payload.state, changedTiles: new Array(20000).fill({ row: 0, column: 0, floodWall: 1 }) },
  });
  const tooLarge = await fetch(baseUrl + "/api/strategist/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: huge,
  });
  assert.equal(tooLarge.status, 413);
});

test("OpenVINO mode executes native inference locally and preserves accurate attribution", { skip: !hasBinding }, async t => {
  const { postAnalyze } = await startTestServer(t);

  // 1. Protect people where learned pair wins rank #1
  const peoplePayload = makeCleanPayload("des_moines", {
    objective: "protect_people",
    engine: "openvino",
    stateRevision: 10,
  });
  const peopleRes = await postAnalyze(peoplePayload);
  assert.equal(peopleRes.status, 200);
  const peopleData = await peopleRes.json();
  assert.equal(peopleData.requestedEngine, "openvino");
  assert.equal(peopleData.actualEngine, "openvino");
  assert.equal(peopleData.source, "neural_verified");
  assert.equal(peopleData.fallbackReason, null);
  assert.equal(peopleData.inference.runtime, "OpenVINO");
  assert.equal(peopleData.inference.device, "CPU");
  assert.ok(peopleData.inference.ms > 0);
  assert.equal(peopleData.recommendations[0].source, "neural_verified");
  assert.ok(peopleData.recommendations[0].modelPrediction);
  assert.ok(peopleData.recommendations[0].predictionError);

  // 2. Economic efficiency where exact_individual actions outrank pairs:
  // top-5 items stay exact_individual (not claimed neural) and bestLearnedPair surfaces separately from same pool.
  const effPayload = makeCleanPayload("des_moines", {
    objective: "economic_efficiency",
    engine: "openvino",
    stateRevision: 11,
  });
  const effRes = await postAnalyze(effPayload);
  assert.equal(effRes.status, 200);
  const effData = await effRes.json();
  assert.equal(effData.actualEngine, "openvino");
  assert.ok(effData.recommendations.every(r => r.source === "exact_individual"));
  assert.ok(effData.recommendations.every(r => r.modelPrediction === null));
  assert.ok(effData.bestLearnedPair);
  assert.equal(effData.bestLearnedPair.source, "neural_verified");
  assert.ok(effData.bestLearnedPair.modelPrediction);
  assert.ok(effData.bestLearnedPair.exact.avoidedDamage > 0);
});

test("worker timeout terminates stuck worker and recovers cleanly for subsequent requests", async t => {
  const service = createStrategistService({ timeoutMs: 40 });
  t.after(() => service.shutdown());

  const payload = makeCleanPayload("des_moines");
  await assert.rejects(
    service.analyze(payload),
    err => err instanceof StrategistServiceError && err.status === 504 && err.code === "STRATEGIST_TIMEOUT"
  );

  // Worker was terminated and next request spawns a fresh worker and succeeds
  const recovered = await service.analyze(payload, { timeoutMs: 30000 });
  assert.equal(recovered.cityId, "des_moines");
  assert.equal(recovered.baseline.totalLoss, 49647250);
  assert.equal(service.getStats().workerGenerations, 2);
});

test("missing OpenVINO runtime falls back gracefully to simulation-based recommendations", async t => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "fg-missing-ov-"));
  const hookPath = path.join(tempDir, "block-ov.cjs");
  const workerPath = path.join(tempDir, "worker-wrapper.mjs");
  const realWorkerUrl = pathToFileURL(path.resolve("backend/strategist/worker.mjs")).href;

  fs.writeFileSync(
    hookPath,
    `const Module = require("node:module");
const orig = Module._load;
Module._load = function(request, parent, isMain) {
  if (request === "openvino-node") {
    const err = new Error("Cannot find module 'openvino-node'");
    err.code = "MODULE_NOT_FOUND";
    throw err;
  }
  return orig.apply(this, arguments);
};`
  );
  fs.writeFileSync(workerPath, `import ${JSON.stringify(realWorkerUrl)};\n`);

  const service = createStrategistService({
    workerPath,
    workerOptions: { execArgv: ["--require", hookPath] },
  });
  t.after(async () => {
    await service.shutdown();
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  const payload = makeCleanPayload("des_moines", { engine: "openvino", objective: "protect_people" });
  const result = await service.analyze(payload);
  assert.equal(result.requestedEngine, "openvino");
  assert.equal(result.actualEngine, "deterministic");
  assert.equal(result.source, "deterministic_fallback");
  assert.equal(result.fallbackReason, "inference_unavailable");
  assert.equal(result.inference, null);
  assert.ok(result.recommendations.length > 0);
  assert.equal(result.bestLearnedPair, null);
});

test("POST /api/strategist/analyze enforces 10 req/min rate limit without blocking /health", async t => {
  const prevRender = process.env.RENDER;
  process.env.RENDER = "";
  t.after(() => {
    if (prevRender === undefined) delete process.env.RENDER;
    else process.env.RENDER = prevRender;
  });

  const { baseUrl, getHealth } = await startTestServer(t);
  const fastPayload = makeCleanPayload("des_moines", { spendingCap: 0, stateRevision: 1 });

  for (let i = 0; i < 10; i++) {
    const res = await fetch(baseUrl + "/api/strategist/analyze", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113." + (i + 1) },
      body: JSON.stringify({ ...fastPayload, stateRevision: i + 1, state: { ...fastPayload.state, stateRevision: i + 1 } }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("x-ratelimit-limit"), "10");
  }

  const limited = await fetch(baseUrl + "/api/strategist/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Forwarded-For": "203.0.113.99" },
    body: JSON.stringify({ ...fastPayload, stateRevision: 11, state: { ...fastPayload.state, stateRevision: 11 } }),
  });
  assert.equal(limited.status, 429);
  const limitedJson = await limited.json();
  assert.equal(limitedJson.code, "RATE_LIMITED");
  assert.ok(limitedJson.retryAfterSeconds >= 1);
  assert.ok(limited.headers.get("retry-after"));

  const health = await getHealth();
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "ok" });
});
