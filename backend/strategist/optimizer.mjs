import { CITY_IDS, cloneSnapshot, simulate, metrics, evaluateActions } from "./simulation.mjs";
import { actionId, generatePairs, evaluateIndividuals } from "./candidates.mjs";
import { pairFeatures } from "./features.mjs";
import { getInferenceService } from "./inference.mjs";

export const objectives = {
  protect_people: ["reducedPopulationExposure", "avoidedDamage", "incrementalCost"],
  economic_efficiency: ["benefitCostRatio", "avoidedDamage", "incrementalCost"],
  protect_infrastructure: ["reducedFloodedCritical", "reducedPopulationExposure", "avoidedDamage"],
};
const shortlistSize = 32;

export function comparator(objective) {
  if (!Object.hasOwn(objectives, objective)) throw RangeError("Unknown objective");
  return (a, b) => {
    for (const key of objectives[objective]) {
      const delta = (b[key] ?? -Infinity) - (a[key] ?? -Infinity);
      if (delta) return key === "incrementalCost" ? -delta : delta;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
}

function estimate(pair, singles, interaction) {
  const [a, b] = pair.actions.map(action => singles.get(actionId(action)));
  const avoidedDamage = a.avoidedDamage + b.avoidedDamage + (interaction?.damageInteraction ?? 0);
  const reducedPopulationExposure = a.reducedPopulationExposure + b.reducedPopulationExposure +
    (interaction?.populationInteraction ?? 0);
  return { ...pair, avoidedDamage, reducedPopulationExposure,
    // Critical counts are outside the two learned targets.
    reducedFloodedCritical: a.reducedFloodedCritical + b.reducedFloodedCritical,
    benefitCostRatio: pair.incrementalCost ? avoidedDamage / pair.incrementalCost : undefined };
}

// Benchmark calls this same path with a fixed pool and an explicit method.
// Exact mode evaluates that pool in full, never the unrestricted action product.
export async function evaluatePool(snapshot, budget, objective, {
  method, poolIds, loadService = getInferenceService,
}) {
  const compare = comparator(objective);
  if (!["neural", "additive", "exact"].includes(method)) throw RangeError("Unknown method");
  if (!CITY_IDS.includes(snapshot.cityId) || snapshot.rows !== 50 || snapshot.cols !== 50 ||
      !Number.isFinite(snapshot.totalAvailableMoney) || !Number.isFinite(budget) ||
      budget < 0 || budget > snapshot.totalAvailableMoney) throw RangeError("Invalid snapshot or budget");
  const copy = cloneSnapshot(snapshot);
  // A smaller spending cap does not represent money already spent.
  const reserved = copy.totalAvailableMoney - budget;
  copy.totalAvailableMoney = budget;
  copy.budgetGiven -= reserved;
  const baseline = simulate(copy);
  const singles = evaluateIndividuals(copy, baseline);
  let pairs = generatePairs(copy);
  if (poolIds) {
    pairs = pairs.filter(p => poolIds.has(p.id));
    if (pairs.length !== poolIds.size) throw Error("Candidate pool changed");
  }
  let interactions, inference = null, failure = null;
  if (method === "neural" && pairs.length) {
    try {
      const service = await loadService();
      const features = pairs.map(p => pairFeatures(copy, baseline, singles, p));
      const t0 = performance.now();
      const values = service.predict(features);
      if (values.length !== pairs.length || !values.every(v =>
        Number.isFinite(v.damageInteraction) && Number.isFinite(v.populationInteraction)))
        throw Error("Invalid interactions");
      inference = { runtime: service.info.runtime, device: service.info.device, ms: performance.now() - t0 };
      interactions = values;
    } catch {
      failure = "inference_unavailable";
    }
  }
  const predictions = method === "exact" ? [] :
    pairs.map((p, i) => estimate(p, singles, interactions?.[i])).sort(compare);
  const shortlist = method === "exact" ? pairs : predictions.slice(0, shortlistSize);
  const verified = shortlist.map(p => {
    const result = evaluateActions(copy, p.actions, baseline);
    if (!result.ok || result.incrementalCost !== p.incrementalCost) throw Error("Pair verification failed");
    const modelPrediction = interactions ? {
      avoidedDamage: p.avoidedDamage, reducedPopulationExposure: p.reducedPopulationExposure,
      totalLoss: baseline.totalLoss - p.avoidedDamage,
      affectedPeople: baseline.affectedPeople - p.reducedPopulationExposure,
      benefitCostRatio: p.benefitCostRatio,
    } : null;
    return { id: p.id, actions: p.actions, ...result, modelPrediction };
  }).sort(compare);
  const counts = { individuals: singles.size, pairs: pairs.length, verifiedPairs: verified.length,
    exactSimulations: 1 + singles.size + verified.length };
  return { method, baseline: metrics(baseline), singles, verified, predictions, counts, inference, failure };
}

export function recommendations(pool, objective) {
  const ranked = [...pool.singles.values(), ...pool.verified].sort(comparator(objective));
  const exactPool = pool.method === "exact";
  const recommendations = ranked.slice(0, 5).map(({ id, actions, modelPrediction = null, ok, ...exact }) => ({
    id, actions: actions.map(({ type, row, column, level }) => ({ type, row, column, level })),
    incrementalCost: exact.incrementalCost, benefitCostRatio: exact.benefitCostRatio,
    source: actions.length === 1 ? "exact_individual" : exactPool ? "exact_pair" :
      modelPrediction ? "neural_verified" : "additive_verified",
    modelPrediction, exact,
  }));
  return { objective, baseline: pool.baseline, counts: pool.counts, inference: pool.inference,
    source: exactPool ? "exact" : pool.inference ? "neural_verified" : "deterministic_fallback",
    fallbackReason: pool.failure, recommendations };
}

// Default to the deterministic shortlist unless validation supports learned ranking.
// Explicit neural mode is available for reproducible comparisons.
export async function recommend(snapshot, remainingBudget, objective, { useModel = false } = {}) {
  const pool = await evaluatePool(snapshot, remainingBudget, objective, {
    method: useModel ? "neural" : "additive",
  });
  if (!useModel) pool.failure = "validation_quality";
  else if (!pool.counts.pairs) pool.failure = "no_legal_pairs";
  return recommendations(pool, objective);
}
