import fs from "node:fs";
import path from "node:path";

export const CITY_IDS = Object.freeze(["iowa_city","davenport","greenville","st_bernard","cedar_rapids","des_moines"]);
const SOURCES_DIR = path.resolve(import.meta.dirname,"../../sources");

const BUILDING_TYPES = new Set([
  "Res1", "Res2", "Res3", "Com", "Ind", "Hos", "Fire", "Pol",
  "School", "Bank", "Chu", "Chse", "Htl", "Com2", "Gas", "Hll"
]);

const CRITICAL_BUILDING_TYPES = new Set([
  "Com", "Ind", "Hos", "Fire", "Pol",
  "School", "Bank", "Chu", "Chse", "Htl", "Com2", "Gas", "Hll"
]);

const RESIDENTIAL_TYPES = new Set(["Res1", "Res2", "Res3"]);
const COMMERCIAL_TYPES = new Set(["Com"]);
const INDUSTRIAL_TYPES = new Set(["Ind"]);

export function loadMetadata() {
  const buildingMetaDict = JSON.parse(
    fs.readFileSync(path.join(SOURCES_DIR, "buildingMetaDict.json"), "utf8")
  );
  const mitigationMetaDataNew = JSON.parse(
    fs.readFileSync(path.join(SOURCES_DIR, "mitigationMetaDataNew.json"), "utf8")
  );
  const mitigationMetaData = JSON.parse(
    fs.readFileSync(path.join(SOURCES_DIR, "mitigationMetaData.json"), "utf8")
  );
  return { buildingMetaDict, mitigationMetaDataNew, mitigationMetaData };
}

export function applyStBernardSmoothing(groundTiles) {
  const rows = groundTiles.length;
  const cols = groundTiles[0].length;
  for (let pass = 0; pass < 3; pass++) {
    const newElevations = [];
    for (let r = 0; r < rows; r++) {
      newElevations[r] = [];
      for (let c = 0; c < cols; c++) {
        const cell = groundTiles[r][c];
        if (!cell || cell.type === "water") {
          newElevations[r][c] = cell ? cell.elevation : 40;
          continue;
        }
        let sum = 0;
        let count = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const nr = r + dr;
            const nc = c + dc;
            if (nr >= 0 && nr < rows && nc >= 0 && nc < cols && groundTiles[nr][nc]) {
              sum += groundTiles[nr][nc].elevation;
              count++;
            }
          }
        }
        const avg = count > 0 ? sum / count : cell.elevation;
        newElevations[r][c] = cell.elevation * 0.4 + avg * 0.6;
      }
    }
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (groundTiles[r][c] && groundTiles[r][c].type !== "water") {
          groundTiles[r][c].elevation = newElevations[r][c];
        }
      }
    }
  }
}

const metadata = loadMetadata();

/**
 * Create a clean, fully serializable simulation snapshot for a built-in city.
 * Strips rendering-only fields (instanceId) while preserving all simulation state.
 */
export function loadSnapshot(cityId) {
  if (!CITY_IDS.includes(cityId)) throw new RangeError("Unknown city");
  const meta = metadata, startingBudget = 50000000, floodThreshold = 55;
  const mapDir = path.join(SOURCES_DIR, "maps", cityId);
  const rawGround = JSON.parse(fs.readFileSync(path.join(mapDir, "GroundTiles.json"), "utf8"));
  const rawSurface = JSON.parse(fs.readFileSync(path.join(mapDir, "SurfaceTiles.json"), "utf8"));

  const rows = 50;
  const cols = 50;
  const groundTiles = new Array(rows);
  const surfaceTiles = new Array(rows);

  for (let r = 0; r < rows; r++) {
    groundTiles[r] = new Array(cols);
    surfaceTiles[r] = new Array(cols);
    for (let c = 0; c < cols; c++) {
      const g = rawGround[r][c];
      groundTiles[r][c] = {
        row: r,
        column: c,
        elevation: g.elevation,
        type: g.type,
        floodWall: g.floodWall || 0,
        floodInsurance: !!g.floodInsurance,
      };
      const s = rawSurface[r][c];
      if (!s || s === 0) {
        surfaceTiles[r][c] = 0;
      } else {
        surfaceTiles[r][c] = {
          row: r,
          column: c,
          elevation: s.elevation,
          type: s.type,
          elevateStructure: s.elevateStructure || 0,
          floodInsurance: !!s.floodInsurance,
          Dryfloodproofing: s.Dryfloodproofing || 0,
          Wetfloodproofing: s.Wetfloodproofing || 0,
          sandBag: s.sandBag || 0,
          peopleOnIt: s.peopleOnIt || 0,
        };
      }
    }
  }

  if (cityId.toLowerCase().includes("st_bernard")) {
    applyStBernardSmoothing(groundTiles);
  }

  const snapshot = {
    cityId,
    rows,
    cols,
    floodThreshold,
    budgetGiven: startingBudget,
    totalAvailableMoney: startingBudget,
    expenses: 0,
    groundTiles,
    surfaceTiles,
    baselineUnmitigatedLoss: null,
  };

  // Compute unmitigated start cost matching main_v33.js line 440
  const baseEval = simulate(snapshot);
  snapshot.baselineUnmitigatedLoss = baseEval.totalLoss;
  snapshot.initialEffectedBuildings = baseEval.affectedBuildings;
  snapshot.initialPeople = baseEval.totalPeople;
  snapshot.initialEffectedPeople = baseEval.affectedPeople;

  return snapshot;
}

export function cloneSnapshot(snap) {
  // Fast manual deep clone of 50x50 typed tile objects (faster & cleaner than JSON roundtrip)
  const rows = snap.rows;
  const cols = snap.cols;
  const groundTiles = new Array(rows);
  const surfaceTiles = new Array(rows);
  for (let r = 0; r < rows; r++) {
    const gRowSrc = snap.groundTiles[r];
    const sRowSrc = snap.surfaceTiles[r];
    const gRow = new Array(cols);
    const sRow = new Array(cols);
    for (let c = 0; c < cols; c++) {
      const g = gRowSrc[c];
      gRow[c] = {
        row: g.row,
        column: g.column,
        elevation: g.elevation,
        type: g.type,
        floodWall: g.floodWall,
        floodInsurance: g.floodInsurance,
      };
      const s = sRowSrc[c];
      if (!s || s === 0) {
        sRow[c] = 0;
      } else {
        sRow[c] = {
          row: s.row,
          column: s.column,
          elevation: s.elevation,
          type: s.type,
          elevateStructure: s.elevateStructure,
          floodInsurance: s.floodInsurance,
          Dryfloodproofing: s.Dryfloodproofing,
          Wetfloodproofing: s.Wetfloodproofing,
          sandBag: s.sandBag,
          peopleOnIt: s.peopleOnIt,
        };
      }
    }
    groundTiles[r] = gRow;
    surfaceTiles[r] = sRow;
  }
  return {
    cityId: snap.cityId,
    rows,
    cols,
    floodThreshold: snap.floodThreshold,
    budgetGiven: snap.budgetGiven,
    totalAvailableMoney: snap.totalAvailableMoney,
    expenses: snap.expenses,
    groundTiles,
    surfaceTiles,
    baselineUnmitigatedLoss: snap.baselineUnmitigatedLoss,
    initialEffectedBuildings: snap.initialEffectedBuildings,
    initialPeople: snap.initialPeople,
    initialEffectedPeople: snap.initialEffectedPeople,
  };
}

export function isABuilding(type) {
  return BUILDING_TYPES.has(type);
}

export function isACriticalBuilding(type) {
  return CRITICAL_BUILDING_TYPES.has(type);
}

export function isBuildingStructure(surfaceTiles, row, column, buildingMetaDict) {
  if (!surfaceTiles || !surfaceTiles[row] || !surfaceTiles[row][column]) return false;
  const tile = surfaceTiles[row][column];
  if (typeof tile === "object" && tile.type && buildingMetaDict && buildingMetaDict[tile.type]) {
    return buildingMetaDict[tile.type];
  }
  return false;
}

export function mitigationFloodLevelPrevention(groundTiles, surfaceTiles, row, column) {
  let result = 0;
  const s = surfaceTiles[row][column];
  const g = groundTiles[row][column];
  if (s && s !== 0) {
    if (s.elevateStructure) result = Math.max(result, s.elevateStructure);
    if (s.sandBag) result = Math.max(result, s.sandBag);
  }
  if (g && g.floodWall) {
    result = Math.max(result, g.floodWall);
  }
  return result;
}

export function maxAllowableFloodLevel(groundTiles, surfaceTiles, row, column) {
  return groundTiles[row][column].elevation + mitigationFloodLevelPrevention(groundTiles, surfaceTiles, row, column);
}

export function updateFloodInformation(snap) {
  const rows = snap.rows;
  const cols = snap.cols;
  const maxFlood = snap.floodThreshold;
  const gTiles = snap.groundTiles;
  const sTiles = snap.surfaceTiles;

  const visited = new Array(rows);
  const floodTiles = new Array(rows);
  for (let i = 0; i < rows; i++) {
    visited[i] = new Uint8Array(cols);
    floodTiles[i] = new Array(cols).fill(0);
  }

  const dirs = [[-1, 0], [0, -1], [1, 0], [0, 1]];
  // Advance the FIFO head in the same order as the game.
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      if (gTiles[i][j].type === "water" && visited[i][j] === 0) {
        const queue = [[i, j]];
        let head = 0;
        visited[i][j] = 1;
        while (head < queue.length) {
          const [x, y] = queue[head++];
          const allowable = maxAllowableFloodLevel(gTiles, sTiles, x, y);
          floodTiles[x][y] = {
            row: x,
            column: y,
            elevation: gTiles[x][y].elevation,
            water_level: Math.max(maxFlood - allowable, 0),
            flood_level: maxFlood,
          };
          for (let d = 0; d < 4; d++) {
            const nx = x + dirs[d][0];
            const ny = y + dirs[d][1];
            if (nx >= 0 && nx < rows && ny >= 0 && ny < cols && visited[nx][ny] === 0) {
              if (maxAllowableFloodLevel(gTiles, sTiles, nx, ny) < maxFlood) {
                queue.push([nx, ny]);
                visited[nx][ny] = 1;
              }
            }
          }
        }
      }
    }
  }
  return floodTiles;
}

export function calculateDamageAndExposure(snap, floodTiles, meta) {
  const { buildingMetaDict } = meta;
  const rows = snap.rows;
  const cols = snap.cols;
  const gTiles = snap.groundTiles;
  const sTiles = snap.surfaceTiles;

  let totalLoss = 0;
  let totalInsurancePayout = 0;
  let floodedTilesCount = 0;
  let totalBuildings = 0;
  let affectedBuildings = 0;
  let totalCritical = 0;
  let floodedCritical = 0;
  let totalRes = 0, floodedRes = 0;
  let totalCom = 0, floodedCom = 0;
  let totalInd = 0, floodedInd = 0;
  let totalPeople = 0;
  let affectedPeople = 0;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const fObj = floodTiles[r][c];
      const isFloodedTile = fObj !== 0;
      if (isFloodedTile && fObj.water_level > 0) {
        floodedTilesCount++;
      }

      const sTile = sTiles[r][c];
      const gTile = gTiles[r][c];

      if (sTile && sTile !== 0) {
        totalPeople += sTile.peopleOnIt || 0;
        if (isFloodedTile) {
          affectedPeople += sTile.peopleOnIt || 0;
        }
      }

      const sMeta = isBuildingStructure(sTiles, r, c, buildingMetaDict);
      if (sMeta && isABuilding(sTile.type)) {
        totalBuildings++;
        if (isFloodedTile) affectedBuildings++;

        if (isACriticalBuilding(sTile.type)) {
          totalCritical++;
          if (isFloodedTile) floodedCritical++;
        }
        if (RESIDENTIAL_TYPES.has(sTile.type)) {
          totalRes++;
          if (isFloodedTile) floodedRes++;
        }
        if (COMMERCIAL_TYPES.has(sTile.type)) {
          totalCom++;
          if (isFloodedTile) floodedCom++;
        }
        if (INDUSTRIAL_TYPES.has(sTile.type)) {
          totalInd++;
          if (isFloodedTile) floodedInd++;
        }

        if (isFloodedTile && fObj.water_level > 0) {
          const h = Math.min(Math.round(fObj.water_level), 24);
          const strDamage = (sMeta.Str_val || 0) * (sMeta.str_func[h] || 0) * 0.01;
          const contDamage = (sMeta.Cont_val || 0) * (sMeta.cont_func[h] || 0) * 0.01;
          let tileDamage = strDamage + contDamage;
          if (sTile.floodInsurance || (gTile && gTile.floodInsurance)) {
            totalInsurancePayout += tileDamage * 0.85;
            tileDamage = tileDamage * 0.15;
          }
          totalLoss += tileDamage;
        }
      }
    }
  }

  return {
    totalLoss,
    totalInsurancePayout: Math.round(totalInsurancePayout),
    floodedTilesCount,
    totalBuildings,
    affectedBuildings,
    totalCritical,
    floodedCritical,
    totalRes,
    floodedRes,
    totalCom,
    floodedCom,
    totalInd,
    floodedInd,
    totalPeople,
    affectedPeople,
  };
}

export function simulate(snap) {
  const meta = metadata;
  const floodTiles = updateFloodInformation(snap);
  const metrics = calculateDamageAndExposure(snap, floodTiles, meta);
  const avoidedLoss =
    snap.baselineUnmitigatedLoss !== null
      ? snap.baselineUnmitigatedLoss - metrics.totalLoss
      : 0;
  const spent = snap.budgetGiven - snap.totalAvailableMoney;
  const bcrPercent =
    spent > 0 ? Math.round((100 * avoidedLoss) / Math.max(1, spent)) : 0;

  return {
    floodTiles,
    ...metrics,
    avoidedLoss,
    spent,
    remainingBudget: snap.totalAvailableMoney,
    bcrPercent,
  };
}

// =========================================================================
// Exact M1 Cost & Action Functions
// =========================================================================
export function getBarrierCost(actionType, snap, row, column, height, meta) {
  const { buildingMetaDict, mitigationMetaDataNew } = meta;
  const building = isBuildingStructure(snap.surfaceTiles, row, column, buildingMetaDict);
  if (actionType === "sandbag" && !building) return NaN;
  const key = actionType === "floodwall" ? "Floodwall" : "Sandbag";
  const rate = mitigationMetaDataNew?.[key]?.cost?.[height]?.Cost;
  if (typeof rate !== "number") return NaN;
  const perim = building ? building.Perimeter : 500;
  return rate * perim;
}

export function getElevateCost(bType, height, meta) {
  const { buildingMetaDict, mitigationMetaDataNew } = meta;
  if (!buildingMetaDict?.[bType]) return 0;
  const area = buildingMetaDict[bType].Area || 1000;
  const unitCost = mitigationMetaDataNew?.ElevateStructure?.cost?.[height]?.Cost ?? 50;
  return unitCost * area;
}

export function getInsuranceCost(bType, meta) {
  const { buildingMetaDict, mitigationMetaDataNew } = meta;
  if (!buildingMetaDict?.[bType]) return 0;
  const bMeta = buildingMetaDict[bType];
  const val = (bMeta.Str_val || 0) + (bMeta.Cont_val || 0);
  const rate =
    mitigationMetaDataNew?.Insurance?.cost?.[bType] ??
    (["Com", "Com2", "Ind", "Hos", "Fire", "Pol", "Wat", "School", "Bank", "Chu", "Chse", "Htl", "Gas", "Hll"].includes(bType)
      ? 0.005
      : 0.01);
  return Math.round(rate * val);
}

const limits = Object.freeze({ floodwall: 4, sandbag: 3, elevate: 10 });
const reject = (reason, cost = 0) => ({ ok: false, reason, cost });

export function validateAction(snap, action) {
  const { type, row, column, level } = action ?? {};
  if (typeof type !== "string" || !Object.hasOwn(limits, type)) return reject("unsupported_action");
  if (!Number.isInteger(row) || !Number.isInteger(column) ||
      row < 0 || row >= snap.rows || column < 0 || column >= snap.cols ||
      !snap.groundTiles[row]?.[column]) return reject("out_of_bounds");
  if (!Number.isInteger(level) || level < 1 || level > limits[type]) return reject("invalid_level");
  const g = snap.groundTiles[row][column];
  const s = snap.surfaceTiles[row][column];
  if (type !== "floodwall" && !isBuildingStructure(snap.surfaceTiles, row, column, metadata.buildingMetaDict))
    return reject("requires_building");
  if ((type === "floodwall" && g.floodWall) || (type === "sandbag" && s.sandBag))
    return reject("locked_barrier");

  let cost;
  if (type === "elevate") {
    const old = s.elevateStructure || 0;
    if (level <= old) return reject("requires_upgrade");
    cost = getElevateCost(s.type, level, metadata) - (old ? getElevateCost(s.type, old, metadata) : 0);
  } else {
    cost = getBarrierCost(type, snap, row, column, level, metadata);
  }
  if (!Number.isFinite(cost) || cost < 0) return reject("invalid_cost");
  if (!Number.isFinite(snap.totalAvailableMoney) || cost > snap.totalAvailableMoney)
    return reject("insufficient_budget", cost);
  return { ok: true, cost };
}

// Only this operation mutates its argument. Pass a working copy.
export function applyActionToSnapshot(snap, action) {
  const result = validateAction(snap, action);
  if (!result.ok) return result;
  const { row, column, type, level } = action;
  if (type === "floodwall") snap.groundTiles[row][column].floodWall = level;
  else if (type === "sandbag") snap.surfaceTiles[row][column].sandBag = level;
  else snap.surfaceTiles[row][column].elevateStructure = level;
  snap.expenses += result.cost;
  snap.totalAvailableMoney -= result.cost;
  return result;
}

export function enumerateLegalActions(snap) {
  const actions = [];
  for (let row = 0; row < snap.rows; row++) {
    for (let column = 0; column < snap.cols; column++) {
      for (const [type, max] of Object.entries(limits)) {
        if (type !== "floodwall" && !snap.surfaceTiles[row][column]) continue;
        for (let level = 1; level <= max; level++) {
          const action = { type, row, column, level };
          const { ok, cost } = validateAction(snap, action);
          if (ok) actions.push({ ...action, cost });
        }
      }
    }
  }
  return actions;
}

export function metrics({ floodTiles, ...values }) {
  return values;
}

export function applySequence(copy, actions) {
  if (!Array.isArray(actions) || !actions.length) return reject("empty_sequence");
  const seen = new Set();
  let cost = 0;
  for (const action of actions) {
    const result = applyActionToSnapshot(copy, action);
    if (!result.ok) return result;
    // Elevation and a barrier can overlap in an M1 replay. Two proposed
    // barriers must occupy distinct tiles, even when their types differ.
    const kind = action.type === "elevate" ? "elevate" : "barrier";
    const key = [action.row, action.column, kind].join("/");
    if (seen.has(key)) return reject("duplicate_or_incompatible");
    seen.add(key);
    cost += result.cost;
  }
  return { ok: true, cost };
}

export function evaluateActions(snap, actions, baseline = simulate(snap)) {
  const copy = cloneSnapshot(snap);
  const result = applySequence(copy, actions);
  if (!result.ok) return result;
  const outcome = metrics(simulate(copy));
  const avoidedDamage = baseline.totalLoss - outcome.totalLoss;
  return {
    ok: true, outcome, incrementalCost: result.cost, avoidedDamage,
    reducedPopulationExposure: baseline.affectedPeople - outcome.affectedPeople,
    reducedFloodedBuildings: baseline.affectedBuildings - outcome.affectedBuildings,
    reducedFloodedCritical: baseline.floodedCritical - outcome.floodedCritical,
    benefitCostRatio: result.cost ? avoidedDamage / result.cost : undefined,
  };
}
