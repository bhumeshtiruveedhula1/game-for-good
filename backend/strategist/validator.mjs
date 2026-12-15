import {
  CITY_IDS,
  cloneSnapshot,
  isBuildingStructure,
  loadMetadata,
  loadSnapshot,
  simulate,
} from "./simulation.mjs";
import { comparator, objectives } from "./optimizer.mjs";

export const MONETARY_TOLERANCE = 1;
export const SUPPORTED_FLOOD_THRESHOLD = 55;
export const CANONICAL_STARTING_BUDGET = 50000000;
export const MAX_CHANGED_TILES = 2500;

export const ALLOWED_OBJECTIVES = Object.freeze(Object.keys(objectives));
export const ALLOWED_ENGINES = Object.freeze(["deterministic", "openvino"]);

const ALLOWED_TOP_LEVEL_KEYS = new Set([
  "cityId",
  "stateRevision",
  "objective",
  "engine",
  "spendingCap",
  "state",
]);

const ALLOWED_STATE_KEYS = new Set([
  "floodThreshold",
  "budgetGiven",
  "remainingBudget",
  "expenses",
  "stateRevision",
  "stateFingerprint",
  "scenario",
  "metrics",
  "changedTiles",
  "unsupportedChanges",
]);

const ALLOWED_SCENARIO_KEYS = new Set([
  "cityId",
  "scenarioMode",
  "weatherPreset",
  "floodThreshold",
  "graphicsQuality",
  "isCustomMap",
  "simulationStatus",
  "isFlooded",
]);

const ALLOWED_TILE_KEYS = new Set([
  "row",
  "column",
  "floodWall",
  "sandBag",
  "elevateStructure",
  "groundFloodInsurance",
  "surfaceFloodInsurance",
  "demolished",
]);

const ALLOWED_METRIC_KEYS = new Set([
  "totalLoss",
  "affectedPeople",
  "totalPeople",
  "affectedBuildings",
  "totalBuildings",
  "floodedCritical",
  "totalCritical",
  "remainingBudget",
  "expenses",
  "baselineUnmitigatedLoss",
  "avoidedLoss",
]);

const metadata = loadMetadata();
const canonicalCache = new Map();

export function getCanonicalSnapshot(cityId) {
  if (!CITY_IDS.includes(cityId)) {
    throw new StrategistValidationError(400, "INVALID_CITY", `Unsupported cityId: ${String(cityId)}`);
  }
  let cached = canonicalCache.get(cityId);
  if (!cached) {
    cached = loadSnapshot(cityId);
    canonicalCache.set(cityId, cached);
  }
  return cloneSnapshot(cached);
}

export class StrategistValidationError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = "StrategistValidationError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function assertAllowedKeys(obj, allowed, context) {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new StrategistValidationError(
        400,
        "UNKNOWN_PROPERTY",
        `Unsupported property "${key}" in ${context}.`
      );
    }
  }
}

function assertFiniteNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new StrategistValidationError(400, "INVALID_NUMBER", `${label} must be a finite number.`);
  }
}

function assertIntegerRange(value, min, max, label) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new StrategistValidationError(
      400,
      "OUT_OF_RANGE",
      `${label} must be an integer between ${min} and ${max}.`
    );
  }
}

function validateScenario(scenario, cityId) {
  if (scenario === undefined) return null;
  if (!isPlainObject(scenario)) {
    throw new StrategistValidationError(400, "INVALID_SCENARIO", "state.scenario must be an object.");
  }
  assertAllowedKeys(scenario, ALLOWED_SCENARIO_KEYS, "state.scenario");
  if (scenario.cityId !== undefined && scenario.cityId !== cityId) {
    throw new StrategistValidationError(
      400,
      "SCENARIO_CITY_MISMATCH",
      "state.scenario.cityId must match cityId."
    );
  }
  if (scenario.isCustomMap === true) {
    throw new StrategistValidationError(
      400,
      "UNSUPPORTED_CUSTOM_MAP",
      "Custom generated maps are not supported by the strategy engine."
    );
  }
  if (
    scenario.floodThreshold !== undefined &&
    scenario.floodThreshold !== SUPPORTED_FLOOD_THRESHOLD
  ) {
    throw new StrategistValidationError(
      400,
      "UNSUPPORTED_THRESHOLD",
      `Only flood threshold ${SUPPORTED_FLOOD_THRESHOLD} is supported.`
    );
  }
  if (
    scenario.scenarioMode !== undefined &&
    !["live", "historical"].includes(scenario.scenarioMode)
  ) {
    throw new StrategistValidationError(400, "INVALID_SCENARIO", "Unsupported scenarioMode.");
  }
  if (
    scenario.weatherPreset !== undefined &&
    !["clear", "rain", "hurricane"].includes(scenario.weatherPreset)
  ) {
    throw new StrategistValidationError(400, "INVALID_SCENARIO", "Unsupported weatherPreset.");
  }
  return scenario;
}

function validateClientMetrics(metrics) {
  if (metrics === undefined) {
    throw new StrategistValidationError(
      400,
      "MISSING_METRICS",
      "state.metrics is required for live-state parity verification."
    );
  }
  if (!isPlainObject(metrics)) {
    throw new StrategistValidationError(400, "INVALID_METRICS", "state.metrics must be an object.");
  }
  assertAllowedKeys(metrics, ALLOWED_METRIC_KEYS, "state.metrics");
  for (const field of ["totalLoss", "remainingBudget"]) {
    assertFiniteNumber(metrics[field], `state.metrics.${field}`);
  }
  for (const field of ["affectedPeople", "affectedBuildings", "floodedCritical"]) {
    if (!Number.isInteger(metrics[field]) || metrics[field] < 0) {
      throw new StrategistValidationError(
        400,
        "INVALID_METRICS",
        `state.metrics.${field} must be a non-negative integer.`
      );
    }
  }
  return metrics;
}

export function validateAnalyzeRequest(body) {
  if (!isPlainObject(body)) {
    throw new StrategistValidationError(400, "MALFORMED_REQUEST", "Request body must be a JSON object.");
  }
  assertAllowedKeys(body, ALLOWED_TOP_LEVEL_KEYS, "request");

  const { cityId, stateRevision, objective, engine = "deterministic", spendingCap, state } = body;

  if (typeof cityId !== "string" || !CITY_IDS.includes(cityId)) {
    throw new StrategistValidationError(
      400,
      "INVALID_CITY",
      `Unsupported cityId. Allowed cities: ${CITY_IDS.join(", ")}.`
    );
  }

  if (stateRevision !== undefined) {
    if (!Number.isInteger(stateRevision) || stateRevision < 0) {
      throw new StrategistValidationError(
        400,
        "INVALID_REVISION",
        "stateRevision must be a non-negative integer."
      );
    }
  }

  if (typeof objective !== "string" || !ALLOWED_OBJECTIVES.includes(objective)) {
    throw new StrategistValidationError(
      400,
      "INVALID_OBJECTIVE",
      `Unsupported objective. Allowed objectives: ${ALLOWED_OBJECTIVES.join(", ")}.`
    );
  }

  if (typeof engine !== "string" || !ALLOWED_ENGINES.includes(engine)) {
    throw new StrategistValidationError(
      400,
      "INVALID_ENGINE",
      `Unsupported engine. Allowed engines: ${ALLOWED_ENGINES.join(", ")}.`
    );
  }

  if (!isPlainObject(state)) {
    throw new StrategistValidationError(400, "MALFORMED_STATE", "state must be an object.");
  }
  assertAllowedKeys(state, ALLOWED_STATE_KEYS, "state");

  if (state.stateRevision !== undefined && stateRevision !== undefined && state.stateRevision !== stateRevision) {
    throw new StrategistValidationError(400, "REVISION_MISMATCH", "state.stateRevision must match stateRevision.");
  }

  if (state.stateFingerprint !== undefined && typeof state.stateFingerprint !== "string") {
    throw new StrategistValidationError(400, "MALFORMED_STATE", "state.stateFingerprint must be a string.");
  }

  if (state.floodThreshold !== SUPPORTED_FLOOD_THRESHOLD) {
    throw new StrategistValidationError(
      400,
      "UNSUPPORTED_THRESHOLD",
      `state.floodThreshold must be ${SUPPORTED_FLOOD_THRESHOLD}.`
    );
  }

  if (state.budgetGiven !== undefined && state.budgetGiven !== CANONICAL_STARTING_BUDGET) {
    throw new StrategistValidationError(
      400,
      "INVALID_BUDGET",
      `state.budgetGiven must equal ${CANONICAL_STARTING_BUDGET}.`
    );
  }

  assertFiniteNumber(state.remainingBudget, "state.remainingBudget");
  if (state.remainingBudget < 0 || state.remainingBudget > CANONICAL_STARTING_BUDGET) {
    throw new StrategistValidationError(
      400,
      "INVALID_BUDGET",
      `state.remainingBudget must be between 0 and ${CANONICAL_STARTING_BUDGET}.`
    );
  }

  const expenses = state.expenses === undefined ? CANONICAL_STARTING_BUDGET - state.remainingBudget : state.expenses;
  assertFiniteNumber(expenses, "state.expenses");
  if (expenses < 0 || expenses > CANONICAL_STARTING_BUDGET) {
    throw new StrategistValidationError(
      400,
      "INVALID_EXPENSES",
      `state.expenses must be between 0 and ${CANONICAL_STARTING_BUDGET}.`
    );
  }
  if (Math.abs(state.remainingBudget + expenses - CANONICAL_STARTING_BUDGET) > MONETARY_TOLERANCE) {
    throw new StrategistValidationError(
      400,
      "BUDGET_EXPENSE_MISMATCH",
      "state.remainingBudget + state.expenses must match the starting $50,000,000 budget."
    );
  }

  const effectiveCap =
    spendingCap === undefined || spendingCap === null ? state.remainingBudget : spendingCap;
  assertFiniteNumber(effectiveCap, "spendingCap");
  if (effectiveCap < 0 || effectiveCap > state.remainingBudget) {
    throw new StrategistValidationError(
      400,
      "INVALID_SPENDING_CAP",
      "spendingCap must satisfy 0 <= spendingCap <= remainingBudget."
    );
  }

  validateScenario(state.scenario, cityId);
  const clientMetrics = validateClientMetrics(state.metrics);
  if (
    clientMetrics &&
    Math.abs(clientMetrics.remainingBudget - state.remainingBudget) > MONETARY_TOLERANCE
  ) {
    throw new StrategistValidationError(
      409,
      "STATE_MISMATCH",
      "Client metrics remainingBudget disagrees with state.remainingBudget.",
      {
        clientRemainingBudget: clientMetrics.remainingBudget,
        stateRemainingBudget: state.remainingBudget,
      }
    );
  }

  if (state.unsupportedChanges !== undefined) {
    if (!Array.isArray(state.unsupportedChanges)) {
      throw new StrategistValidationError(400, "MALFORMED_STATE", "state.unsupportedChanges must be an array.");
    }
    if (state.unsupportedChanges.length > 0) {
      const actions = [...new Set(state.unsupportedChanges.map(item => String(item?.action || "unsupported_change")))];
      throw new StrategistValidationError(
        422,
        "UNSUPPORTED_LIVE_STATE",
        `Current city contains unsupported gameplay modifications (${actions.join(", ")}) that cannot be faithfully reconstructed in the canonical strategy snapshot.`,
        { unsupportedActions: actions }
      );
    }
  }

  const changedTiles = state.changedTiles === undefined ? [] : state.changedTiles;
  if (!Array.isArray(changedTiles)) {
    throw new StrategistValidationError(400, "MALFORMED_STATE", "state.changedTiles must be an array.");
  }
  if (changedTiles.length > MAX_CHANGED_TILES) {
    throw new StrategistValidationError(
      400,
      "TOO_MANY_TILES",
      `state.changedTiles cannot exceed ${MAX_CHANGED_TILES} entries.`
    );
  }

  const seenCoords = new Set();
  const normalizedTiles = [];

  for (let i = 0; i < changedTiles.length; i++) {
    const tile = changedTiles[i];
    if (!isPlainObject(tile)) {
      throw new StrategistValidationError(400, "MALFORMED_TILE", `changedTiles[${i}] must be an object.`);
    }
    assertAllowedKeys(tile, ALLOWED_TILE_KEYS, `changedTiles[${i}]`);
    assertIntegerRange(tile.row, 0, 49, `changedTiles[${i}].row`);
    assertIntegerRange(tile.column, 0, 49, `changedTiles[${i}].column`);

    const coordKey = `${tile.row},${tile.column}`;
    if (seenCoords.has(coordKey)) {
      throw new StrategistValidationError(
        400,
        "DUPLICATE_TILE",
        `Duplicate changedTiles entry at (${tile.row}, ${tile.column}).`
      );
    }
    seenCoords.add(coordKey);

    const normalized = { row: tile.row, column: tile.column };
    if (tile.floodWall !== undefined) {
      assertIntegerRange(tile.floodWall, 0, 4, `changedTiles[${i}].floodWall`);
      normalized.floodWall = tile.floodWall;
    }
    if (tile.sandBag !== undefined) {
      assertIntegerRange(tile.sandBag, 0, 3, `changedTiles[${i}].sandBag`);
      normalized.sandBag = tile.sandBag;
    }
    if (tile.elevateStructure !== undefined) {
      assertIntegerRange(tile.elevateStructure, 0, 10, `changedTiles[${i}].elevateStructure`);
      normalized.elevateStructure = tile.elevateStructure;
    }
    if (tile.groundFloodInsurance !== undefined) {
      if (typeof tile.groundFloodInsurance !== "boolean") {
        throw new StrategistValidationError(
          400,
          "INVALID_INSURANCE",
          `changedTiles[${i}].groundFloodInsurance must be a boolean.`
        );
      }
      normalized.groundFloodInsurance = tile.groundFloodInsurance;
    }
    if (tile.surfaceFloodInsurance !== undefined) {
      if (typeof tile.surfaceFloodInsurance !== "boolean") {
        throw new StrategistValidationError(
          400,
          "INVALID_INSURANCE",
          `changedTiles[${i}].surfaceFloodInsurance must be a boolean.`
        );
      }
      normalized.surfaceFloodInsurance = tile.surfaceFloodInsurance;
    }
    if (tile.demolished !== undefined) {
      if (typeof tile.demolished !== "boolean") {
        throw new StrategistValidationError(
          400,
          "INVALID_DEMOLITION",
          `changedTiles[${i}].demolished must be a boolean.`
        );
      }
      normalized.demolished = tile.demolished;
    }

    normalizedTiles.push(normalized);
  }

  return {
    cityId,
    stateRevision: stateRevision ?? state.stateRevision ?? 0,
    stateFingerprint: state.stateFingerprint ?? null,
    objective,
    engine,
    spendingCap: effectiveCap,
    remainingBudget: state.remainingBudget,
    expenses,
    changedTiles: normalizedTiles,
    clientMetrics,
  };
}

export function reconstructSnapshot(validated) {
  const snapshot = getCanonicalSnapshot(validated.cityId);

  for (const tile of validated.changedTiles) {
    const { row, column } = tile;
    const g = snapshot.groundTiles[row][column];
    const s = snapshot.surfaceTiles[row][column];
    const hasBuilding = Boolean(isBuildingStructure(snapshot.surfaceTiles, row, column, metadata.buildingMetaDict));

    if (tile.demolished === true) {
      if (!s || s === 0) {
        throw new StrategistValidationError(
          400,
          "INVALID_DEMOLITION",
          `Cannot mark tile (${row}, ${column}) as demolished because it has no canonical building.`
        );
      }
      if (
        (tile.sandBag && tile.sandBag > 0) ||
        (tile.elevateStructure && tile.elevateStructure > 0) ||
        tile.surfaceFloodInsurance === true
      ) {
        throw new StrategistValidationError(
          400,
          "INVALID_DEMOLITION",
          `Demolished tile (${row}, ${column}) cannot carry active surface mitigations.`
        );
      }
      snapshot.surfaceTiles[row][column] = 0;
      if (tile.floodWall !== undefined) g.floodWall = tile.floodWall;
      if (tile.groundFloodInsurance !== undefined) g.floodInsurance = tile.groundFloodInsurance;
      continue;
    }

    if (tile.floodWall !== undefined) {
      g.floodWall = tile.floodWall;
    }
    if (tile.groundFloodInsurance !== undefined) {
      g.floodInsurance = tile.groundFloodInsurance;
    }

    const mutatesSurface =
      tile.sandBag !== undefined ||
      tile.elevateStructure !== undefined ||
      tile.surfaceFloodInsurance !== undefined;

    if (mutatesSurface) {
      const hasPositiveSurface =
        (tile.sandBag && tile.sandBag > 0) ||
        (tile.elevateStructure && tile.elevateStructure > 0) ||
        tile.surfaceFloodInsurance === true;

      if (!s || s === 0 || !hasBuilding) {
        if (hasPositiveSurface) {
          throw new StrategistValidationError(
            400,
            "REQUIRES_BUILDING",
            `Tile (${row}, ${column}) has no canonical building for sandbag, elevation, or surface insurance.`
          );
        }
      } else {
        if (tile.sandBag !== undefined) s.sandBag = tile.sandBag;
        if (tile.elevateStructure !== undefined) s.elevateStructure = tile.elevateStructure;
        if (tile.surfaceFloodInsurance !== undefined) s.floodInsurance = tile.surfaceFloodInsurance;
      }
    }
  }

  snapshot.totalAvailableMoney = validated.remainingBudget;
  snapshot.expenses = validated.expenses;

  const baselineResult = simulate(snapshot);

  if (validated.clientMetrics) {
    const cm = validated.clientMetrics;
    const lossDelta = Math.abs(baselineResult.totalLoss - cm.totalLoss);
    const budgetDelta = Math.abs(baselineResult.remainingBudget - cm.remainingBudget);
    const mismatches = [];

    if (lossDelta > MONETARY_TOLERANCE) {
      mismatches.push(`totalLoss (expected ${baselineResult.totalLoss}, got ${cm.totalLoss})`);
    }
    if (baselineResult.affectedPeople !== cm.affectedPeople) {
      mismatches.push(`affectedPeople (expected ${baselineResult.affectedPeople}, got ${cm.affectedPeople})`);
    }
    if (baselineResult.affectedBuildings !== cm.affectedBuildings) {
      mismatches.push(`affectedBuildings (expected ${baselineResult.affectedBuildings}, got ${cm.affectedBuildings})`);
    }
    if (baselineResult.floodedCritical !== cm.floodedCritical) {
      mismatches.push(`floodedCritical (expected ${baselineResult.floodedCritical}, got ${cm.floodedCritical})`);
    }
    if (budgetDelta > MONETARY_TOLERANCE) {
      mismatches.push(`remainingBudget (expected ${baselineResult.remainingBudget}, got ${cm.remainingBudget})`);
    }

    if (mismatches.length > 0) {
      throw new StrategistValidationError(
        409,
        "STATE_MISMATCH",
        `Live game metrics do not match reconstructed simulation state: ${mismatches.join("; ")}.`,
        {
          expected: {
            totalLoss: baselineResult.totalLoss,
            affectedPeople: baselineResult.affectedPeople,
            affectedBuildings: baselineResult.affectedBuildings,
            floodedCritical: baselineResult.floodedCritical,
            remainingBudget: baselineResult.remainingBudget,
          },
          received: cm,
        }
      );
    }
  }

  return { snapshot, baselineResult };
}

function describeActionTarget(snapshot, action) {
  const s = snapshot.surfaceTiles[action.row]?.[action.column];
  const g = snapshot.groundTiles[action.row]?.[action.column];
  if (s && s !== 0 && s.type) {
    const bMeta = metadata.buildingMetaDict?.[s.type];
    return {
      targetKind: "building",
      targetCode: s.type,
      targetLabel: bMeta?.name || s.type,
    };
  }
  const gType = g?.type || "land";
  const labelMap = {
    water: "River / Water",
    parking_lot: "Parking Lot",
    parks: "Park / Open Space",
    road: "Road",
  };
  return {
    targetKind: "ground",
    targetCode: gType,
    targetLabel: labelMap[gType] || "Open Land",
  };
}

function formatMoney(amount) {
  return "$" + Math.round(amount).toLocaleString("en-US");
}

function actionDisplayName(action) {
  if (action.type === "floodwall") return `Flood Wall (${action.level} ft)`;
  if (action.type === "sandbag") return `Sandbags (${action.level} ft)`;
  return `Elevate Structure (+${action.level} ft)`;
}

function isUsefulItem(item, objective, spendingCap) {
  const cost = item.incrementalCost;
  if (!Number.isFinite(cost) || cost < 0 || cost > spendingCap) return null;

  const {
    avoidedDamage = 0,
    reducedPopulationExposure = 0,
    reducedFloodedBuildings = 0,
    reducedFloodedCritical = 0,
  } = item.exact;

  const hasAnyBenefit =
    avoidedDamage > 0 ||
    reducedPopulationExposure > 0 ||
    reducedFloodedBuildings > 0 ||
    reducedFloodedCritical > 0;

  if (!hasAnyBenefit) return null;

  if (objective === "economic_efficiency") {
    if (avoidedDamage <= 0 || cost <= 0 || !Number.isFinite(item.benefitCostRatio)) return null;
    return { secondaryBenefitOnly: false, secondaryBenefitNote: null };
  }

  if (objective === "protect_people") {
    if (reducedPopulationExposure > 0) {
      return { secondaryBenefitOnly: false, secondaryBenefitNote: null };
    }
    if (avoidedDamage > 0 || reducedFloodedCritical > 0) {
      return {
        secondaryBenefitOnly: true,
        secondaryBenefitNote:
          "Secondary benefit: reduces modeled loss or critical exposure without changing affected population count.",
      };
    }
    return null;
  }

  if (objective === "protect_infrastructure") {
    if (reducedFloodedCritical > 0) {
      return { secondaryBenefitOnly: false, secondaryBenefitNote: null };
    }
    if (reducedPopulationExposure > 0 || avoidedDamage > 0) {
      return {
        secondaryBenefitOnly: true,
        secondaryBenefitNote:
          "Secondary benefit: reduces population exposure or modeled loss without changing flooded critical-building count.",
      };
    }
    return null;
  }

  return null;
}

function decorateRecommendation(entry, snapshot, objective, usefulness) {
  const actions = entry.actions.map(a => ({
    type: a.type,
    row: a.row,
    column: a.column,
    level: a.level,
    title: actionDisplayName(a),
    ...describeActionTarget(snapshot, a),
  }));

  const isPair = actions.length > 1;
  const costText = formatMoney(entry.incrementalCost);
  const lossText = formatMoney(entry.exact.avoidedDamage);
  const popSaved = entry.exact.reducedPopulationExposure;
  const critSaved = entry.exact.reducedFloodedCritical;

  let explanation = isPair
    ? `This combined pair costs ${costText}. In the current game scenario, simulation estimates ${lossText} less modeled loss and ${popSaved} fewer people exposed to flooding. The combined intervention was evaluated as one strategy because defenses can interact.`
    : `This intervention costs ${costText}. In the current game scenario, simulation estimates ${lossText} less modeled loss and ${popSaved} fewer people exposed to flooding.`;

  if (critSaved > 0) {
    explanation += ` Flooded critical buildings decrease by ${critSaved}.`;
  }
  if (usefulness.secondaryBenefitOnly && usefulness.secondaryBenefitNote) {
    explanation += ` ${usefulness.secondaryBenefitNote}`;
  }

  let predictionError = null;
  if (entry.modelPrediction) {
    predictionError = {
      avoidedDamageError: entry.modelPrediction.avoidedDamage - entry.exact.avoidedDamage,
      populationExposureError:
        entry.modelPrediction.reducedPopulationExposure - entry.exact.reducedPopulationExposure,
    };
  }

  return {
    id: entry.id,
    actions,
    incrementalCost: entry.incrementalCost,
    benefitCostRatio: entry.benefitCostRatio ?? null,
    source: entry.source,
    secondaryBenefitOnly: usefulness.secondaryBenefitOnly,
    secondaryBenefitNote: usefulness.secondaryBenefitNote,
    modelPrediction: entry.modelPrediction,
    predictionError,
    exact: entry.exact,
    explanation,
  };
}

export function formatStrategistResponse({
  validated,
  snapshot,
  pool,
  baseRecommendations,
  elapsedMs,
}) {
  const compare = comparator(validated.objective);
  const allRanked = [...pool.singles.values(), ...pool.verified].sort(compare);

  const filteredTop = [];
  for (const candidate of allRanked) {
    const formattedEntry = {
      id: candidate.id,
      actions: candidate.actions.map(({ type, row, column, level }) => ({ type, row, column, level })),
      incrementalCost: candidate.incrementalCost,
      benefitCostRatio: candidate.benefitCostRatio,
      source:
        candidate.actions.length === 1
          ? "exact_individual"
          : candidate.modelPrediction
            ? "neural_verified"
            : "additive_verified",
      modelPrediction: candidate.modelPrediction ?? null,
      exact: {
        outcome: candidate.outcome,
        incrementalCost: candidate.incrementalCost,
        avoidedDamage: candidate.avoidedDamage,
        reducedPopulationExposure: candidate.reducedPopulationExposure,
        reducedFloodedBuildings: candidate.reducedFloodedBuildings,
        reducedFloodedCritical: candidate.reducedFloodedCritical,
        benefitCostRatio: candidate.benefitCostRatio,
      },
    };
    const usefulness = isUsefulItem(formattedEntry, validated.objective, validated.spendingCap);
    if (!usefulness) continue;
    filteredTop.push(decorateRecommendation(formattedEntry, snapshot, validated.objective, usefulness));
    if (filteredTop.length >= 5) break;
  }

  const actualEngine = pool.inference ? "openvino" : "deterministic";
  const topHasLearnedPair = filteredTop.some(r => r.source === "neural_verified");

  let bestLearnedPair = null;
  if (validated.engine === "openvino" && pool.inference && !topHasLearnedPair) {
    const topIds = new Set(filteredTop.map(r => r.id));
    for (const pair of pool.verified) {
      if (!pair.modelPrediction || topIds.has(pair.id)) continue;
      const formattedPair = {
        id: pair.id,
        actions: pair.actions.map(({ type, row, column, level }) => ({ type, row, column, level })),
        incrementalCost: pair.incrementalCost,
        benefitCostRatio: pair.benefitCostRatio,
        source: "neural_verified",
        modelPrediction: pair.modelPrediction,
        exact: {
          outcome: pair.outcome,
          incrementalCost: pair.incrementalCost,
          avoidedDamage: pair.avoidedDamage,
          reducedPopulationExposure: pair.reducedPopulationExposure,
          reducedFloodedBuildings: pair.reducedFloodedBuildings,
          reducedFloodedCritical: pair.reducedFloodedCritical,
          benefitCostRatio: pair.benefitCostRatio,
        },
      };
      const usefulness = isUsefulItem(formattedPair, validated.objective, validated.spendingCap);
      if (usefulness) {
        bestLearnedPair = decorateRecommendation(formattedPair, snapshot, validated.objective, usefulness);
        break;
      }
    }
  }

  return {
    cityId: validated.cityId,
    stateRevision: validated.stateRevision,
    stateFingerprint: validated.stateFingerprint,
    objective: validated.objective,
    requestedEngine: validated.engine,
    actualEngine,
    source: baseRecommendations.source,
    fallbackReason: baseRecommendations.fallbackReason ?? null,
    spendingCap: validated.spendingCap,
    baseline: baseRecommendations.baseline,
    counts: baseRecommendations.counts,
    inference: baseRecommendations.inference,
    elapsedMs,
    recommendations: filteredTop,
    bestLearnedPair,
  };
}
