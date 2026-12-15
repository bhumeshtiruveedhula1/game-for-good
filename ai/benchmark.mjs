import fs from "node:fs";
import assert from "node:assert/strict";
import { applyActionToSnapshot, loadSnapshot } from "../backend/strategist/simulation.mjs";
import { evaluatePool, objectives, recommendations } from "../backend/strategist/optimizer.mjs";
import { getInferenceService } from "../backend/strategist/inference.mjs";
import stats from "./artifacts/dataset_stats.json" with { type: "json" };

// Load only pool membership. All singles and pair outcomes are recomputed from the city.
const ids = new Map();
for (const line of fs.readFileSync(new URL("./data/pairs.jsonl", import.meta.url), "utf8").trim().split("\n")) {
  const { scenarioId, candidateId, split } = JSON.parse(line);
  if (split === "train") continue;
  if (!ids.has(scenarioId)) ids.set(scenarioId, new Set());
  ids.get(scenarioId).add(candidateId.slice(scenarioId.length + 1));
}

async function run(snap, objective, method, poolIds) {
  const t0 = performance.now();
  const pool = await evaluatePool(snap, snap.totalAvailableMoney, objective, { method, poolIds });
  const results = recommendations(pool, objective);
  const elapsedMs = performance.now() - t0;
  if (method === "neural") assert.equal(pool.inference?.runtime, "OpenVINO");
  return { method, pool, elapsedMs, bestOverall: results.recommendations[0].id };
}

function score(scenario, objective, run, truth) {
  const { method, pool, elapsedMs, bestOverall } = run;
  const exact = new Map(truth.map(item => [item.id, item]));
  const top10 = new Set(truth.slice(0, 10).map(item => item.id));
  const ranked = method === "exact" ? pool.verified : pool.predictions;
  assert.equal(ranked.length, truth.length);
  const mae = key => ranked.reduce((sum, item) => sum + Math.abs(item[key] - exact.get(item.id)[key]), 0) / ranked.length;
  const hits = items => items.filter(item => top10.has(item.id)).length / 10;
  const best = pool.verified[0];
  const primary = objectives[objective][0];
  return {
    split: scenario.split, scenario: scenario.scenarioId, objective, method, ...pool.counts,
    damageMAE: mae("avoidedDamage"), populationMAE: mae("reducedPopulationExposure"),
    recallAt10: hits(ranked.slice(0, 10)), top10CoverageInVerified: hits(pool.verified),
    bestVerifiedPair: best.id, avoidedDamage: best.avoidedDamage, reducedExposure: best.reducedPopulationExposure,
    reducedCritical: best.reducedFloodedCritical, cost: best.incrementalCost, bcr: best.benefitCostRatio,
    primary, regret: truth[0][primary] - best[primary], exactBestIdMatch: best.id === truth[0].id,
    bestOverall, inferenceMs: pool.inference?.ms ?? "", elapsedMs,
  };
}

const service = await getInferenceService();
service.inferNormalized(new Float32Array(service.schema.encodedOrder.length));
const rows = [];
for (const scenario of stats.scenarios.filter(s => s.split !== "train")) {
  const snap = loadSnapshot(scenario.scenarioId.split("/")[0]);
  for (const a of scenario.defenses) assert.equal(applyActionToSnapshot(snap, a).cost, a.cost);
  const poolIds = ids.get(scenario.scenarioId);
  assert.equal(poolIds.size, scenario.sampled);
  for (const objective of Object.keys(objectives)) {
    const runs = [];
    for (const method of ["additive", "neural", "exact"]) {
      const result = await run(snap, objective, method, poolIds);
      console.log(scenario.scenarioId, objective, method, Math.round(result.elapsedMs));
      runs.push(result);
    }
    assert.equal(runs[0].pool.counts.exactSimulations, runs[1].pool.counts.exactSimulations);
    for (const result of runs) rows.push(score(scenario, objective, result, runs[2].pool.verified));
  }
}
const csv = [Object.keys(rows[0]), ...rows.map(Object.values)].map(r => r.join(",")).join("\n");
fs.writeFileSync(new URL("../M2B_BENCHMARK_RESULTS.csv", import.meta.url), csv + "\n");
