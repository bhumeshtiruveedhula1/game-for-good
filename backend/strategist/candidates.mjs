import { applySequence, cloneSnapshot, enumerateLegalActions, evaluateActions, simulate } from "./simulation.mjs";

const two = value => String(value).padStart(2, "0");
export const actionId = a => [two(a.row), two(a.column), a.type, two(a.level)].join("-");
export const pairId = (a, b) => [actionId(a), actionId(b)].sort().join("+");

export function evaluateIndividuals(snapshot, baseline = simulate(snapshot), actions = enumerateLegalActions(snapshot)) {
  const singles = new Map();
  for (const action of actions) {
    const id = actionId(action);
    if (singles.has(id)) continue;
    const result = evaluateActions(snapshot, [action], baseline);
    if (!result.ok) throw new Error(result.reason);
    singles.set(id, { id, actions: [action], ...result });
  }
  return singles;
}

// One half of the radius-two Manhattan neighborhood, in row-major order.
// Each distinct tile pair is visited once, with at most four barrier combinations.
const offsets = [[0,1], [0,2], [1,-1], [1,0], [1,1], [2,0]];

export function generatePairs(snapshot) {
  if (snapshot.totalAvailableMoney === 0) return [];
  const cells = [];
  for (let row = 0; row < snapshot.rows; row++) {
    cells[row] = [];
    for (let column = 0; column < snapshot.cols; column++) {
      const g = snapshot.groundTiles[row][column], s = snapshot.surfaceTiles[row][column];
      const cell = cells[row][column] = [];
      if (!g.floodWall) cell.push({ type: "floodwall", row, column, level: 4 });
      if (s && !s.sandBag) cell.push({ type: "sandbag", row, column, level: 3 });
    }
  }
  const pairs = [];
  for (const row of cells) for (const cell of row) for (const a of cell) {
    for (const [dr, dc] of offsets) {
      for (const b of cells[a.row + dr]?.[a.column + dc] ?? []) {
        const actions = [a, b];
        const result = applySequence(cloneSnapshot(snapshot), actions);
        if (result.ok) pairs.push({ id: pairId(a,b), actions, incrementalCost: result.cost,
          manhattanDistance: dr + Math.abs(dc) });
      }
    }
  }
  return pairs;
}
