import assert from "node:assert/strict";
import fs from "node:fs";
import { encode, getInferenceService } from "../backend/strategist/inference.mjs";
import vectors from "./artifacts/parity_vectors.json" with { type: "json" };

const service = await getInferenceService();
const x = vectors.map(v => v.x);
const batch = encode(x, service.schema);
const expected = vectors.flatMap(v => v.normalized);
const error = service.inferNormalized(batch).map((v, i) => Math.abs(v - expected[i]));
assert.ok(Math.max(...error) < 1e-5);
function measure(buffer, count) {
  for (let i = 0; i < 20; i++) service.inferNormalized(buffer);
  const t0 = performance.now();
  for (let i = 0; i < count; i++) service.inferNormalized(buffer);
  return (performance.now() - t0) / count;
}
const stats = { ...service.info, rows: x.length, maxAbsNormalized: Math.max(...error),
  meanAbsNormalized: error.reduce((s, v) => s + v, 0) / error.length,
  warmSingleMs: measure(encode(x.slice(0, 1), service.schema), 500), warmBatch64Ms: measure(batch, 200) };
console.log(stats);
fs.writeFileSync(new URL("./artifacts/node_inference.json", import.meta.url), JSON.stringify(stats, null, 2) + "\n");
