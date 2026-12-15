import test from "node:test";
import assert from "node:assert/strict";
import f from "./m2a-fixtures.json" with { type: "json" };
import { loadSnapshot, cloneSnapshot, simulate, enumerateLegalActions, validateAction,
  applyActionToSnapshot, evaluateActions, loadMetadata, getInsuranceCost } from "../backend/strategist/simulation.mjs";

const dm = loadSnapshot("des_moines");
const original = structuredClone(dm);
const { parity } = f;
function matches(actual, fixture) {
  for (const [key, expected] of Object.entries(fixture)) assert.equal(actual[key], expected, key);
}

test("M2A clean city metrics and action inventory", () => {
  matches(simulate(dm), parity.desMoinesUnmitigated);
  matches(simulate(loadSnapshot("cedar_rapids")), parity.cedarRapidsUnmitigated);
  matches(simulate(loadSnapshot("iowa_city")), parity.iowaCityUnmitigated);
  const actions = enumerateLegalActions(dm);
  for (const [key, expected] of Object.entries(f.actionCountsDesMoines))
    assert.equal(actions.filter(a => key === "total" || a.type === key).length, expected);
});

test("M1 configuration including pre-existing insurance", () => {
  const copy = cloneSnapshot(dm);
  const { placements, ...expected } = parity.desMoinesExpB;
  for (const p of placements) {
    if (p.type === "insurance") {
      assert.equal(validateAction(copy, p).ok, false);
      const s = copy.surfaceTiles[p.row][p.column];
      assert.equal(getInsuranceCost(s.type, loadMetadata()), p.cost);
      s.floodInsurance = copy.groundTiles[p.row][p.column].floodInsurance = true;
      copy.expenses += p.cost;
      copy.totalAvailableMoney -= p.cost;
    } else assert.deepEqual(applyActionToSnapshot(copy, p), { ok: true, cost: p.cost });
  }
  matches(simulate(copy), expected);
  assert.deepEqual(dm, original);
});

test("exact counterfactuals, sub-additivity and zero + zero synergy preserve original", () => {
  for (const p of f.counterfactuals) {
    const result = evaluateActions(dm, [p]);
    matches(result, { incrementalCost: p.cost, avoidedDamage: p.avoidedDamage,
      reducedPopulationExposure: p.popSaved, reducedFloodedBuildings: p.bldSaved });
    matches(result.outcome, { totalLoss: p.postTotalLoss, affectedPeople: p.postAffectedPeople });
  }
  for (const p of f.pairInteractions) {
    const a = evaluateActions(dm, [p.a1]), b = evaluateActions(dm, [p.a2]);
    const both = evaluateActions(dm, [p.a1, p.a2]);
    assert.deepEqual([a.avoidedDamage, b.avoidedDamage], [p.gain1, p.gain2]);
    assert.equal(both.avoidedDamage - a.avoidedDamage - b.avoidedDamage, p.interactionDelta);
    matches(both, { incrementalCost: p.costBoth, avoidedDamage: p.gainBoth,
      reducedPopulationExposure: p.popSavedBoth, benefitCostRatio: p.gainBoth / p.costBoth });
  }
  assert.deepEqual(dm, original);
});

test("eligibility, integer bounds, locks, upgrades and sequential budget", () => {
  const copy = cloneSnapshot(dm);
  const e = { type: "elevate", row: 1, column: 26, level: 1, cost: -1 };
  const { a1, a2 } = f.pairInteractions.at(-1);
  for (const bad of [{level:undefined}, {type:"insurance"}, {type:"pump"}, {row:-1}, {row:50},
    {column:1.2}, {column:"26"}, {column:50}, {level:0}, {level:11}, {level:NaN},
    {level:1.5}, {type:"sandbag",level:4}, {type:"floodwall",level:5},
    {...a1,type:"sandbag",level:1}, {...a1,type:"elevate"}])
    assert.equal(validateAction(dm, {...e, ...bad}).ok, false);
  assert.equal(applyActionToSnapshot(copy, e).cost, 300000);
  assert.equal(validateAction(copy, e).ok, false);
  assert.equal(applyActionToSnapshot(copy, {...e, level:10}).cost, 240000);
  assert.equal(validateAction(copy, e).ok, false);
  assert.equal(evaluateActions(dm, [e,{...e,level:2}]).ok, false);
  const wall = { ...e, type: "floodwall" };
  const sand = { ...e, type: "sandbag" };
  assert.equal(evaluateActions(dm, [wall, sand]).ok, false);
  assert.equal(evaluateActions(dm, [wall, wall]).ok, false);
  assert.equal(evaluateActions(dm, [sand, sand]).ok, false);
  copy.totalAvailableMoney = 189999;
  assert.equal(evaluateActions(copy, [a1,a2]).ok, false);
  assert.equal(applyActionToSnapshot(copy, a1).cost, 95000);
  assert.equal(validateAction(copy, {...a1, level:1}).ok, false);
  assert.equal(validateAction(copy, {...a2, cost:0}).ok, false);
  assert.deepEqual(dm, original);
});
