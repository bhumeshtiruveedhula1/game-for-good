# FloodGame Strategist API

This document describes the live FloodGame strategy endpoint and the client-side game-state bridge added in Milestone 2C (`competition/m2c-gameplay-intelligence`).

## Endpoint: `POST /api/strategist/analyze`

Evaluates legal single and paired mitigation actions on a validated live city state using a persistent Node.js worker thread (`backend/strategist/worker.mjs`).

- **Content-Type:** `application/json`
- **Maximum Request Body:** `512kb` (`inflate: false`, returns `413` above limit)
- **Concurrency:** Maximum `1` active analysis per application instance (`409` with `code: "STRATEGIST_BUSY"` if already computing)
- **Timeout:** Configurable via `STRATEGIST_TIMEOUT_MS` (default `30000` ms; returns `504` with `code: "STRATEGIST_TIMEOUT"` and restarts the worker)
- **Existing routes:** `/health` and all existing game/logging routes remain non-blocking during strategist computation.

### Request Schema

```json
{
  "cityId": "des_moines",
  "stateRevision": 4,
  "objective": "protect_people",
  "engine": "openvino",
  "spendingCap": 50000000,
  "state": {
    "floodThreshold": 55,
    "budgetGiven": 50000000,
    "remainingBudget": 50000000,
    "expenses": 0,
    "stateRevision": 4,
    "scenario": {
      "cityId": "des_moines",
      "scenarioMode": "live",
      "weatherPreset": "clear",
      "floodThreshold": 55,
      "isCustomMap": false
    },
    "metrics": {
      "totalLoss": 49647250,
      "affectedPeople": 3460,
      "affectedBuildings": 110,
      "floodedCritical": 45,
      "remainingBudget": 50000000
    },
    "changedTiles": [],
    "unsupportedChanges": []
  }
}
```

#### Top-Level Fields

| Field | Required | Allowed Values / Rules |
|---|---:|---|
| `cityId` | Yes | `"iowa_city"`, `"davenport"`, `"greenville"`, `"st_bernard"`, `"cedar_rapids"`, `"des_moines"` |
| `stateRevision` | Optional | Non-negative integer; if also present in `state.stateRevision`, both must match |
| `objective` | Yes | `"protect_people"`, `"economic_efficiency"`, `"protect_infrastructure"` |
| `engine` | Optional | `"deterministic"` (default) or `"openvino"` |
| `spendingCap` | Optional | Finite number with `0 <= spendingCap <= state.remainingBudget`; defaults to `state.remainingBudget` |
| `state` | Yes | Plain object matching the mutable-state overlay schema below |

Unknown top-level, state, scenario, metric, or tile properties are rejected (`400 UNKNOWN_PROPERTY`). Client-supplied terrain elevations, damage curves, mitigation prices, or model paths are never accepted.

#### `state` Overlay Fields

- `floodThreshold`: Required, must equal `55`.
- `budgetGiven`: Optional, if supplied must equal `50000000`.
- `remainingBudget`: Required finite number in `[0, 50000000]`.
- `expenses`: Optional (defaults to `50000000 - remainingBudget`), finite number in `[0, 50000000]` satisfying `|(remainingBudget + expenses) - 50000000| <= 1`.
- `scenario`: Optional object (`cityId`, `scenarioMode` in `["live", "historical"]`, `weatherPreset` in `["clear", "rain", "hurricane"]`, `floodThreshold: 55`, `isCustomMap: false`).
- `changedTiles`: Array of up to `2500` unique tile records:
  - `row`: integer `0..49`
  - `column`: integer `0..49`
  - `floodWall`: optional integer `0..4`
  - `sandBag`: optional integer `0..3`
  - `elevateStructure`: optional integer `0..10`
  - `groundFloodInsurance`: optional boolean
  - `surfaceFloodInsurance`: optional boolean
  - `demolished`: optional boolean (requires canonical surface tile; cannot combine with active surface mitigations)
- `unsupportedChanges`: Optional array; any non-empty array is rejected (`422 UNSUPPORTED_LIVE_STATE`), e.g., when the player used Add Structure, Change Tile, or Relocate Structure.
- `metrics`: Required parity check object (`totalLoss`, `affectedPeople`, `affectedBuildings`, `floodedCritical`, `remainingBudget`). Missing `metrics` returns `400 MISSING_METRICS` so live-state parity cannot be bypassed. Reconstructed baseline metrics must agree with `metrics`:
  - `|reconstructed.totalLoss - metrics.totalLoss| <= 1`
  - `|reconstructed.remainingBudget - metrics.remainingBudget| <= 1`
  - Exact integer equality for `affectedPeople`, `affectedBuildings`, and `floodedCritical`.
  - Any mismatch returns `409 STATE_MISMATCH`.

### Observed Response Example (`des_moines`, `protect_people`, `openvino`)

```json
{
  "cityId": "des_moines",
  "stateRevision": 4,
  "stateFingerprint": null,
  "objective": "protect_people",
  "requestedEngine": "openvino",
  "actualEngine": "openvino",
  "source": "neural_verified",
  "fallbackReason": null,
  "spendingCap": 50000000,
  "baseline": {
    "totalLoss": 49647250,
    "totalInsurancePayout": 0,
    "floodedTilesCount": 967,
    "totalBuildings": 471,
    "affectedBuildings": 110,
    "totalCritical": 246,
    "floodedCritical": 45,
    "totalRes": 225,
    "floodedRes": 65,
    "totalCom": 99,
    "floodedCom": 22,
    "totalInd": 3,
    "floodedInd": 2,
    "totalPeople": 15350,
    "affectedPeople": 3460,
    "avoidedLoss": 0,
    "spent": 0,
    "remainingBudget": 50000000,
    "bcrPercent": 0
  },
  "counts": {
    "individuals": 16136,
    "pairs": 20604,
    "verifiedPairs": 32,
    "exactSimulations": 16169
  },
  "inference": {
    "runtime": "OpenVINO",
    "device": "CPU",
    "ms": 63.766999999999825
  },
  "elapsedMs": 5116.7615000000005,
  "recommendations": [
    {
      "id": "16-19-floodwall-04+17-18-sandbag-03",
      "actions": [
        {
          "type": "floodwall",
          "row": 16,
          "column": 19,
          "level": 4,
          "title": "Flood Wall (4 ft)",
          "targetKind": "building",
          "targetCode": "Htl",
          "targetLabel": "Hotel"
        },
        {
          "type": "sandbag",
          "row": 17,
          "column": 18,
          "level": 3,
          "title": "Sandbags (3 ft)",
          "targetKind": "building",
          "targetCode": "Com",
          "targetLabel": "Commercial"
        }
      ],
      "incrementalCost": 103720,
      "benefitCostRatio": 11.357500964134207,
      "source": "neural_verified",
      "secondaryBenefitOnly": false,
      "secondaryBenefitNote": null,
      "modelPrediction": {
        "avoidedDamage": 1178026.9624565558,
        "reducedPopulationExposure": 160.06019394566565,
        "totalLoss": 48469223.037543446,
        "affectedPeople": 3299.9398060543344,
        "benefitCostRatio": 11.35776091840104
      },
      "predictionError": {
        "avoidedDamageError": 26.962456555804238,
        "populationExposureError": 0.06019394566564529
      },
      "exact": {
        "outcome": {
          "totalLoss": 48469250,
          "totalInsurancePayout": 0,
          "floodedTilesCount": 965,
          "totalBuildings": 471,
          "affectedBuildings": 108,
          "totalCritical": 246,
          "floodedCritical": 43,
          "totalRes": 225,
          "floodedRes": 65,
          "totalCom": 99,
          "floodedCom": 21,
          "totalInd": 3,
          "floodedInd": 2,
          "totalPeople": 15350,
          "affectedPeople": 3300,
          "avoidedLoss": 1178000,
          "spent": 103720,
          "remainingBudget": 49896280,
          "bcrPercent": 1136
        },
        "incrementalCost": 103720,
        "avoidedDamage": 1178000,
        "reducedPopulationExposure": 160,
        "reducedFloodedBuildings": 2,
        "reducedFloodedCritical": 2,
        "benefitCostRatio": 11.357500964134207
      },
      "explanation": "This combined pair costs $103,720. In the current game scenario, simulation estimates $1,178,000 less modeled loss and 160 fewer people exposed to flooding. The combined intervention was evaluated as one strategy because defenses can interact. Flooded critical buildings decrease by 2."
    }
  ],
  "bestLearnedPair": null
}
```

### Error Responses

All errors return JSON without stack traces:

| HTTP Status | `code` | Meaning |
|---:|---|---|
| `400` | `INVALID_CITY`, `OUT_OF_RANGE`, `DUPLICATE_TILE`, `UNKNOWN_PROPERTY`, `INVALID_SPENDING_CAP`, `UNSUPPORTED_THRESHOLD`, `MALFORMED_STATE`, `MISSING_METRICS`, `TOO_MANY_TILES`, etc. | Request failed input validation |
| `409` | `STATE_MISMATCH` | Reconstructed simulation metrics disagree with live client metrics |
| `409` | `STRATEGIST_BUSY` | Another analysis request is already running on the worker |
| `413` | `Request rejected` | Request payload exceeds `512kb` |
| `422` | `UNSUPPORTED_LIVE_STATE` | Live city contains structural/terrain mutations outside the supported mutable overlay |
| `429` | `RATE_LIMITED` | Client exceeded the conservative `10` requests/minute public strategist limit (`Retry-After` header set) |
| `503` | `STRATEGIST_WORKER_FAILED` / `STRATEGIST_WORKER_EXITED` | Worker exited unexpectedly and will restart on the next request |
| `504` | `STRATEGIST_TIMEOUT` | Worker exceeded computation timeout and was terminated and reset |

### Public Abuse Protection & Proxy Trust

- Bounded in-memory per-IP rate limiting applies before JSON body parsing: `10` requests/minute on `POST /api/strategist/analyze`, `60` requests/minute on `POST /log`, and `120` requests/minute on authenticated admin log endpoints, returning HTTP `429` with `Retry-After`.
- Express `trust proxy` defaults to `false` so spoofed client `X-Forwarded-For` headers cannot bypass rate limits. Only when `RENDER=true` does the server trust a single reverse-proxy hop (`app.set("trust proxy", 1)`).

## Frontend Bridge: `window.floodIntelligenceBridge`

Defined in `js/main_v33.js` without exposing private closure references:

- `isReady()`: Returns whether a city scene and grids are active.
- `getCurrentState()`: Returns the compact mutable-state overlay (`cityId`, `floodThreshold`, `budgetGiven`, `remainingBudget`, `expenses`, `stateRevision`, `stateFingerprint`, `scenario`, `metrics`, `changedTiles`, `unsupportedChanges`).
- `getCurrentScenario()`: Returns `{ cityId, scenarioMode, weatherPreset, floodThreshold, graphicsQuality, isCustomMap, simulationStatus, isFlooded }`.
- `getCurrentMetrics()`: Returns current simulator metrics (`totalLoss`, `affectedPeople`, `totalBuildings`, `affectedBuildings`, `totalCritical`, `floodedCritical`, `remainingBudget`, `expenses`, `baselineUnmitigatedLoss`, `avoidedLoss`).
- `getStateRevision()`: Returns the monotonic integer `stateRevision`.
- `getStateFingerprint()`: Returns the deterministic fingerprint string for the current state.
- `focusTile(row, column)`: Moves the existing `cameraControls` to focus on `(row, column)`.
- `highlightTile(row, column, options)` / `highlightTiles(tiles)`: Highlights recommended tile(s) in cyan (`#00f0ff`).
- `clearHighlights()`: Clears cyan recommendation highlights and restores original building material emissive state.
- `setFloodExposureVisible(visible)` / `isFloodExposureVisible()`: Toggles the simulator-derived flood exposure overlay (`orange/red`).
- `openMitigationControls(action)`: Selects `(action.row, action.column)`, opens the existing left HUD Abilities tab, pre-fills the recommended level without auto-purchasing, and highlights the target control.
