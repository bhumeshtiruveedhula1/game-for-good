import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { loadSnapshot, simulate, evaluateActions } from "../backend/strategist/simulation.mjs";
import { actionId, pairId, evaluateIndividuals, generatePairs } from "../backend/strategist/candidates.mjs";
import { pairFeatures } from "../backend/strategist/features.mjs";
import { encode, getInferenceService } from "../backend/strategist/inference.mjs";
import { comparator, recommend, evaluatePool, recommendations } from "../backend/strategist/optimizer.mjs";
import schema from "../ai/artifacts/model_metadata.json" with { type: "json" };
import vectors from "../ai/artifacts/parity_vectors.json" with { type: "json" };
import fixture from "./m2a-fixtures.json" with { type: "json" };

const dm = loadSnapshot("des_moines");
const original = structuredClone(dm);
const pairs = generatePairs(dm);
let hasBinding = true;
try { createRequire(import.meta.url).resolve("openvino-node"); } catch { hasBinding = false; }

test("unique local maximum-level pairs include the zero-benefit wall closure", () => {
  const ids = new Set();
  for (const pair of pairs) {
    const [a,b] = pair.actions;
    assert.ok(actionId(a) < actionId(b));
    assert.equal(pairId(b,a), pair.id);
    assert.equal(pair.manhattanDistance, Math.abs(a.row-b.row) + Math.abs(a.column-b.column));
    assert.ok(pair.manhattanDistance > 0 && pair.manhattanDistance <= 2);
    for (const item of pair.actions) assert.equal(item.level, { floodwall:4, sandbag:3 }[item.type]);
    ids.add(pair.id);
  }
  assert.equal(ids.size, pairs.length);
  const { a1, a2 } = fixture.pairInteractions.at(-1);
  const synergy = pairs.find(p => p.id === pairId(a1,a2));
  assert.equal(synergy.incrementalCost, 190000);
  const result = evaluateActions(dm, synergy.actions);
  assert.equal(result.avoidedDamage, 448000);
  assert.equal(result.reducedPopulationExposure, 60);
  assert.deepEqual(dm, original);
});

test("production features match saved held-out inputs exactly and contain no pair targets", () => {
  const x = vectors[0].x;
  const pair = pairs.find(p => p.actions.every((a, i) => {
    const key = i === 0 ? "a_" : "b_";
    return a.row === x[key+"row"] && a.column === x[key+"column"] && a.type === x[key+"candidate_type"];
  }));
  const baseline = simulate(dm);
  const singles = evaluateIndividuals(dm, baseline, pair.actions);
  const features = pairFeatures(dm, baseline, singles, pair);
  assert.deepEqual(features, x);
  assert.deepEqual(Object.keys(features), schema.rawOrder);
  assert.equal(schema.rawOrder.length, 56);
  assert.ok(schema.targets.every(k => !(k in x)));
  assert.ok(!schema.categories.a_city_id.includes("des_moines"));
  assert.ok(!schema.categories.b_city_id.includes("cedar_rapids"));
  assert.equal(encode([features], schema).length, schema.encodedOrder.length);
  assert.throws(() => encode([{...features, incrementalCost: NaN}], schema));
});

test("OpenVINO CPU shares a compiled model and matches normalized PyTorch outputs", { skip: !hasBinding }, async () => {
  const service = await getInferenceService();
  assert.equal(service, await getInferenceService());
  assert.equal(service.info.device, "CPU");
  for (const rows of [vectors, vectors.slice(0,1)]) {
    const inputs = rows.map(r => r.x);
    const expected = rows.flatMap(r => r.normalized);
    const actual = service.inferNormalized(encode(inputs, service.schema));
    assert.equal(actual.length, expected.length);
    assert.ok(actual.every((v,i) => Math.abs(v - expected[i]) < 1e-5));
    const prediction = service.predict(inputs);
    for (const [i,item] of prediction.entries()) for (const [j,key] of schema.targets.entries()) {
      const normalized = (item[key] - schema.outputs.mean[j]) / schema.outputs.scale[j];
      assert.ok(Math.abs(normalized - expected[i*2+j]) < 1e-5);
    }
  }
});

test("objective priorities and canonical tie breaks", () => {
  const a = { id:"a", reducedPopulationExposure:5, avoidedDamage:200, incrementalCost:100,
    reducedFloodedCritical:1, benefitCostRatio:2 };
  const b = { ...a, id:"b", reducedPopulationExposure:4, reducedFloodedCritical:2, benefitCostRatio:3 };
  assert.ok(comparator("protect_people")(a,b) < 0);
  assert.ok(comparator("protect_infrastructure")(a,b) > 0);
  assert.ok(comparator("economic_efficiency")(a,b) > 0);
  assert.ok(comparator("protect_people")(a,{...a, id:"b"}) < 0);
  assert.ok(comparator("economic_efficiency")(a,{...a, incrementalCost:200}) < 0);
});

test("default and failed inference produce identical verified ordering without mutating the city", async () => {
  const objective = "protect_people";
  const result = await recommend(dm, dm.totalAvailableMoney, objective);
  const pool = await evaluatePool(dm, dm.totalAvailableMoney, objective, { method:"neural",
    loadService: async () => ({ predict() { throw Error("inference failed"); } }) });
  const fallback = recommendations(pool, objective);
  assert.equal(fallback.source, "deterministic_fallback");
  assert.equal(fallback.inference, null);
  assert.equal(fallback.fallbackReason, "inference_unavailable");
  assert.equal(result.recommendations.length, 5);
  assert.deepEqual(result.recommendations, fallback.recommendations);
  assert.equal(result.counts.individuals, 16136);
  assert.equal(result.counts.verifiedPairs, 32);
  assert.equal(result.counts.exactSimulations, 16169);
  for (const r of result.recommendations) {
    const { ok, ...exact } = evaluateActions(dm, r.actions);
    assert.equal(ok, true);
    assert.deepEqual(r.exact, exact);
  }
  assert.deepEqual(dm, original);
});

test("optional learned shortlist always verifies recommendations and respects remaining money", async () => {
  const result = await recommend(dm, 190000, "protect_people", { useModel:true });
  assert.equal(result.source, hasBinding ? "neural_verified" : "deterministic_fallback");
  assert.equal(result.counts.verifiedPairs, 32);
  for (const r of result.recommendations) {
    assert.ok(r.incrementalCost <= 190000);
    assert.equal(r.exact.outcome.remainingBudget, 190000 - r.incrementalCost);
    assert.equal(r.exact.avoidedDamage, evaluateActions(dm, r.actions).avoidedDamage);
    if (r.actions.length === 2 && hasBinding) assert.ok(r.modelPrediction);
  }
  assert.deepEqual(dm, original);
  await assert.rejects(recommend(dm, -1, "protect_people"), RangeError);
  await assert.rejects(recommend(dm, 50000001, "protect_people"), RangeError);
  await assert.rejects(recommend(dm, 100, "other"), RangeError);
});


test("zero budget produces no candidates or predictions", async () => {
  const result = await recommend(dm, 0, "economic_efficiency", { useModel:true });
  assert.deepEqual(result.recommendations, []);
  assert.equal(result.counts.exactSimulations, 1);
  assert.equal(result.baseline.remainingBudget, 0);
  assert.equal(result.inference, null);
  assert.deepEqual(dm, original);
});
