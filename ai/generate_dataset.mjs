import fs from "node:fs";
import path from "node:path";
import { CITY_IDS, loadSnapshot, simulate, applyActionToSnapshot, enumerateLegalActions,
  evaluateActions } from "../backend/strategist/simulation.mjs";
import { pairId, generatePairs, evaluateIndividuals } from "../backend/strategist/candidates.mjs";
import { pairFeatures } from "../backend/strategist/features.mjs";

const start = performance.now();
const data = path.join(import.meta.dirname, "data");
fs.mkdirSync(data, { recursive: true });
const file = path.join(data, "pairs.jsonl");
fs.writeFileSync(file, "");
let seed = 42;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function defend(snap) {
  const { floodTiles } = simulate(snap);
  const candidates = enumerateLegalActions(snap).filter(a =>
    a.type !== "sandbag" && floodTiles[a.row][a.column] && snap.surfaceTiles[a.row][a.column]);
  const defenses = [];
  while (candidates.length && defenses.length < 4) {
    const [pick] = candidates.splice(Math.floor(rand() * candidates.length), 1);
    if (defenses.some(a => a.row === pick.row && a.column === pick.column)) continue;
    if (applyActionToSnapshot(snap, pick).ok) defenses.push(pick);
  }
  return defenses;
}

// Stratify before pair evaluation. Sample flood paths where both barriers
// can block propagation, exposed buildings, other wet sites and dry controls.
function sample(snap, baseline, pool) {
  const groups = [[], [], [], []];
  const wet = a => baseline.floodTiles[a.row][a.column] !== 0;
  const blockable = a => {
    const g = snap.groundTiles[a.row][a.column];
    return wet(a) && g.type !== "water" && g.elevation + a.level >= snap.floodThreshold;
  };
  for (const pair of pool) {
    const actions = pair.actions;
    const index = actions.every(blockable) ? 0 :
      actions.some(a => wet(a) && snap.surfaceTiles[a.row][a.column]) ? 1 :
      actions.some(wet) ? 2 : 3;
    groups[index].push(pair);
  }
  const selected = groups.flatMap((group, i) => shuffle(group).splice(0, [1000, 600, 300, 100][i]));
  for (const group of groups) selected.push(...group.slice(0, 2000 - selected.length));
  return selected;
}

function distribution(values) {
  return { negative: values.filter(x => x < 0).length, zero: values.filter(x => x === 0).length,
    positive: values.filter(x => x > 0).length, min: Math.min(...values), max: Math.max(...values),
    mean: values.reduce((sum, x) => sum + x, 0) / values.length };
}

const fixtureId = pairId({ type: "floodwall", row: 8, column: 18, level: 4 },
  { type: "floodwall", row: 7, column: 19, level: 4 });
const all = [], ids = new Set();
const stats = { seed, duplicates: 0, missing: 0, combinations: {}, scenarios: [] };
for (const city of CITY_IDS) for (const state of ["clean", "partial_defended"]) {
  const snap = loadSnapshot(city);
  const defenses = state === "clean" ? [] : defend(snap);
  const scenarioId = city + "/" + state;
  const split = city === "des_moines" ? "test" : city === "cedar_rapids" ? "validation" : "train";
  const baseline = simulate(snap);
  const pool = generatePairs(snap).filter(p => city !== "des_moines" || p.id !== fixtureId);
  const pairs = sample(snap, baseline, pool);
  const singles = evaluateIndividuals(snap, baseline, pairs.flatMap(p => p.actions));
  const rows = [];
  for (const pair of pairs) {
    const candidateId = scenarioId + "/" + pair.id;
    if (ids.has(candidateId)) stats.duplicates++;
    ids.add(candidateId);
    const x = pairFeatures(snap, baseline, singles, pair);
    const exact = evaluateActions(snap, pair.actions, baseline);
    if (!exact.ok || exact.incrementalCost !== x.incrementalCost) throw Error(candidateId);
    const y = {
      damageInteraction: exact.avoidedDamage - x.a_avoidedDamage - x.b_avoidedDamage,
      populationInteraction: exact.reducedPopulationExposure - x.a_reducedExposure - x.b_reducedExposure,
    };
    stats.missing += Object.values({ ...x, ...y }).filter(v =>
      !Number.isFinite(v) && !(typeof v === "string" && v.length)).length;
    const types = pair.actions.map(a => a.type).sort().join("+");
    stats.combinations[types] = (stats.combinations[types] ?? 0) + 1;
    all.push({ ...y, split, benefit: exact.avoidedDamage,
      bothZero: !x.a_avoidedDamage && !x.b_avoidedDamage && !x.a_reducedExposure && !x.b_reducedExposure });
    rows.push(JSON.stringify({ scenarioId, candidateId, split, x, y }));
  }
  fs.appendFileSync(file, rows.join("\n") + "\n");
  stats.scenarios.push({ scenarioId, split, defenses, eligible: pool.length, sampled: rows.length });
  console.log(scenarioId, rows.length, "of", pool.length);
}
if (stats.missing || stats.duplicates) throw Error("Invalid dataset");
stats.total = all.length;
for (const split of ["train", "validation", "test"]) {
  const rows = all.filter(r => r.split === split);
  stats[split] = { rows: rows.length, bothZero: rows.filter(r => r.bothZero).length };
  for (const key of ["benefit", "damageInteraction", "populationInteraction"])
    stats[split][key] = distribution(rows.map(r => r[key]));
}
stats.seconds = (performance.now() - start) / 1000;
fs.writeFileSync(path.join(import.meta.dirname, "artifacts/dataset_stats.json"), JSON.stringify(stats, null, 2) + "\n");
console.log(stats.total, stats.seconds);
