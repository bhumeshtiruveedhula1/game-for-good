import { actionId } from "./candidates.mjs";
import { isBuildingStructure, loadMetadata } from "./simulation.mjs";
const meta = loadMetadata();

export function extractPreActionFeatures(snap, baseEval, action, stateLabel) {
  const r = action.row;
  const c = action.column;
  const g = snap.groundTiles[r][c];
  const s = snap.surfaceTiles[r][c];
  const bMeta = isBuildingStructure(snap.surfaceTiles, r, c, meta.buildingMetaDict);
  const fTile = baseEval.floodTiles[r][c];

  // Neighborhood 3x3 terrain & flood exposure (excluding center cell)
  let nbCount = 0, elevSum = 0, elevMin = 999, elevMax = -999, waterNb = 0, floodedNb = 0, nbDepthSum = 0;
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr, nc = c + dc;
      if (nr >= 0 && nr < snap.rows && nc >= 0 && nc < snap.cols) {
        nbCount++;
        const ng = snap.groundTiles[nr][nc];
        const nf = baseEval.floodTiles[nr][nc];
        elevSum += ng.elevation;
        if (ng.elevation < elevMin) elevMin = ng.elevation;
        if (ng.elevation > elevMax) elevMax = ng.elevation;
        if (ng.type === "water") waterNb++;
        if (nf !== 0) {
          floodedNb++;
          nbDepthSum += nf.water_level;
        }
      }
    }
  }

  return {
    city_id: snap.cityId,
    scenario_state: stateLabel,
    flood_threshold: snap.floodThreshold,
    row: r,
    column: c,
    ground_type: g.type,
    terrain_elevation: +g.elevation.toFixed(3),
    current_flooded: fTile !== 0 ? 1 : 0,
    current_water_depth: fTile !== 0 ? +fTile.water_level.toFixed(3) : 0,
    building_type: s && s !== 0 ? s.type : "NONE",
    building_value: bMeta ? (bMeta.Str_val || 0) + (bMeta.Cont_val || 0) : 0,
    population: s && s !== 0 ? (s.peopleOnIt || 0) : 0,
    existing_flood_wall: g.floodWall || 0,
    existing_sandbag: s && s !== 0 ? (s.sandBag || 0) : 0,
    existing_elevate: s && s !== 0 ? (s.elevateStructure || 0) : 0,
    existing_insurance: s && s !== 0 && s.floodInsurance ? 1 : 0,
    nb_mean_elev: +(elevSum / nbCount).toFixed(3),
    nb_min_elev: +elevMin.toFixed(3),
    nb_max_elev: +elevMax.toFixed(3),
    nb_water_count: waterNb,
    nb_flooded_count: floodedNb,
    nb_mean_flood_depth: floodedNb > 0 ? +(nbDepthSum / floodedNb).toFixed(3) : 0,
    candidate_type: action.type,
    candidate_level: action.level,
    candidate_cost: action.cost,
  };
}

export function pairFeatures(snapshot, baseline, singles, pair) {
  const state = snapshot.expenses ? "partial_defended" : "clean";
  const inputs = {};
  for (const [i, prefix] of ["a", "b"].entries()) {
    const action = pair.actions[i];
    const single = singles.get(actionId(action));
    const features = extractPreActionFeatures(snapshot, baseline, { ...action, cost: single.incrementalCost }, state);
    for (const [name, value] of Object.entries(features)) inputs[prefix + "_" + name] = value;
    inputs[prefix + "_avoidedDamage"] = single.avoidedDamage;
    inputs[prefix + "_reducedExposure"] = single.reducedPopulationExposure;
  }
  inputs.manhattanDistance = pair.manhattanDistance;
  inputs.incrementalCost = pair.incrementalCost;
  return inputs;
}
