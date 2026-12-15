# M2B implementation report

## Release decision

Keep deterministic individual evaluation, additive pair ranking and exact verification of the best 32 predicted pairs as the default. The trained model recovered the same winners but made larger prediction errors and retrieved fewer exact top-ten IDs. Cedar Rapids validation supports this choice independently of the Des Moines test. Explicit neural evaluation is available. There is no blocker to using the numerical engine locally.

M1 is preserved in local checkpoint `0da9f857cd3764db32e773c822c984453d262d75` on `competition/m1-stabilization`, based on `bdf22603e20b72e68a84da6166e2674cdd085112`. The M1 diff was matched to the M2A audit and scanned for secrets and temporary files before checkpointing. M2B work is local on `competition/m2b-ai-engine`. No push, deployment, frontend integration, map edits, damage-curve changes or server route changes were made.

## Numerical parity

| M2A scenario | Game loss | People affected | Buildings affected | Critical flooded |
|---|---:|---:|---:|---:|
| Des Moines clean | $49,647,250 | 3,460 | 110 | 45 / 246 |
| Des Moines M1 configuration | $38,319,550 | 3,180 | 104 | 39 / 246 |
| Cedar Rapids clean | $39,551,400 | 2,275 | 65 | 49 / 211 |
| Iowa City clean | $91,856,550 | 6,585 | 156 | 87 / 122 |

The M1 configuration spent $3,125,800, left $46,874,200 and avoided $11,327,700. The game’s rounded whole-scenario BCR was 362%. All metrics recorded in M2A matched exactly. The Iowa City critical count is an additional simulator measurement. The replay reconstructs pre-existing insured tiles in the test. The strategist offers no insurance purchases. `totalLoss` follows the existing game accounting, including the treatment of insurance, Wat and Com2.

All seven individual counterfactuals and five interaction cases passed. At (1,26), combining elevation 10 with a four-foot wall had a −$180,000 interaction. The four-foot walls at (8,18) and (7,19) cost $190,000 together, saved zero individually and jointly avoided $448,000 and 60 exposures. The latter pair is retained by production generation and explicitly excluded from both Des Moines evaluation samples. It is a regression check only.

## Production interfaces

| M2A interface | Production equivalent |
|---|---|
| `createCitySnapshot(cityId, meta, ...)` | `loadSnapshot(cityId)` loads verified metadata, six allowed maps, $50 million and threshold 55 |
| `cloneSnapshot` | Same manual grid and tile copy |
| `evaluateSnapshot` | `simulate` retains the flood grid and original damage and exposure metrics |
| `applyMitigationAction` | `validateAction` and `applyActionToSnapshot` enforce bounds, locks, levels, eligibility, incremental upgrades and actual affordability |
| `enumerateLegalActions` | Same three enabled action families, with strictly higher elevation upgrades |
| Counterfactual loop | `evaluateActions` clones once, applies sequentially and computes marginal effects against the supplied or freshly simulated baseline |
| `extractPreActionFeatures` | Original 25 fields per action, extended by `pairFeatures` |

The original propagation order, flood threshold, St. Bernard smoothing, metadata-driven prices and damage functions are retained. The simulator supports legitimate M1 history, including elevation plus a barrier. Pair generation uses only maximum-level barriers at distinct sites. Six forward offsets cover Manhattan distances one and two without a global Cartesian product. Each pair is validated on a working copy. Neither a pair’s individual effect nor a supplied cost determines eligibility.

Des Moines starts with 10,000 legal walls, 1,416 sandbag actions and 4,720 elevations. The optimizer evaluates all 16,136 individually, including zero-benefit actions, against one baseline. The clean full pair universe has 20,604 candidates. Only 32 pairs are simulated after ranking. Final ranking combines verified pairs and exact singles and returns at most five. People ranking uses population, damage and lower cost. Efficiency uses BCR, damage and lower cost. Infrastructure uses critical sites, population and damage. Canonical IDs resolve remaining ties. Marginal BCR is a ratio and is undefined for zero cost.

The CPU service initializes lazily and reuses one compiled network and synchronous inference request per process. A missing binding, model load failure or invalid inference result falls back to additive ranking and exact verification. Returned source flags distinguish verified individual, additive and learned choices. The default path performs no inference.

## Training and conversion

Seed 42 produced 24,000 unique scenario/candidate IDs in 19.26 seconds, with zero duplicates and zero missing values. The 12 states contributed 2,000 pairs each. There were 16,313 wall-wall, 6,862 mixed and 825 sandbag-sandbag cases. Of all pairs, 12,860 avoided positive damage, 11,140 avoided zero damage and 11,062 had zero individual damage and population effects on both actions.

Training interaction ranges were −$89,100 to $450,000 and −5 to 60 people. Validation had the same extrema. Held-out ranges were $0 to $450,000 and 0 to 100 people. Full signed counts, means, sampled states and defenses are in `ai/artifacts/dataset_stats.json`. The generated JSONL stays local and can be rebuilt with `node ai/generate_dataset.mjs`.

The 108 → 64 → 32 → 16 → 2 FP32 network selected epoch 18 of 23 based on Cedar Rapids loss. Normalized Huber losses for train, validation and test were 0.037933, 0.066279 and 0.182158. See [the model card](AI_MODEL_CARD.md) for the split, training settings and limitations. All labels are simulated educational game outcomes.

The export maps each trained linear layer to ONNX MatMul and Add, preserves ReLU, checks opset 17 and converts to dynamic-batch OpenVINO IR with `compress_to_fp16=False`. Node reads the saved feature and normalization schema. Normalized error against PyTorch was measured before restoring units.

| CPU comparison | Rows | Maximum absolute error | Mean absolute error |
|---|---:|---:|---:|
| Python OpenVINO | 4,000 | 5.96 × 10⁻⁸ | 4.38 × 10⁻⁹ |
| Node OpenVINO | 64 | 5.96 × 10⁻⁸ | 4.60 × 10⁻⁹ |

The local runtime reported CPU, GPU.0 and GPU.1. Only CPU executed inference on the local Intel Core i7-14650HX. OpenVINO 2026.5.1 read the IR in 26.93 ms and compiled in 120.70 ms. Mean warm tensor calls took 0.0378 ms for one row and 0.0598 ms for 64 rows, after 20 warmups and over 500 and 200 iterations respectively. These measurements exclude feature assembly. No hosted device or NPU claim is made.

## Recommendation benchmark

[The CSV](M2B_BENCHMARK_RESULTS.csv) covers 36 runs across validation and test, two states each, three objectives and three methods. Each row starts from a loaded scenario, reconstructs the same sampled set of 2,000 candidate IDs and recomputes outcomes. Ground truth is exhaustive within that sample. This does not establish the best pair across the full map. No saved pair labels are read into ranking.

Timing begins after model warmup, scenario restoration and reading pool IDs. It includes the working copy, baseline, all legal singles, bounded pair generation and filtering, applicable feature assembly, preprocessing, prediction, ranking, exact verification and final recommendations. Each method runs independently. Exact simulation counts include one baseline, every single and the verified pairs. The benchmark reports pair quality separately from the combined winner in `bestOverall`.

Recall is the fraction of exact top-ten pair IDs in the initial ranked ten. Coverage counts the same IDs among verified pairs. Regret is the exact winner’s primary metric less that of the best verified pair, measured in people, ratio or critical buildings as applicable. Exact winner ID match also checks the tie-breaks. The table averages the six Des Moines runs per method.

| Method | Damage MAE | People MAE | Recall@10 | Coverage | Mean simulations | Mean seconds |
|---|---:|---:|---:|---:|---:|---:|
| Additive | $3,139.58 | 0.370 | 83.3% | 93.3% | 16,160 | 4.005 |
| Neural | $3,536.12 | 0.443 | 76.7% | 93.3% | 16,160 | 4.123 |
| Exact | $0 | 0 | 100% | 100% | 18,128 | 4.444 |

Both shortlists recovered the exact best pair in all six held-out comparisons, with zero primary regret. In each state, the people winner protected 160 people and avoided $1,178,000 for $103,720. Efficiency selected $896,000 in savings for $55,440. Infrastructure protected two critical buildings and 160 people for $129,200. The shortlist methods saved 1,968 pair simulations per run. Shared exact work still takes seconds. Timing differences between shortlists vary with local load and do not establish a useful learned speed advantage.

## Verification and file inventory

All 16 Node tests passed with zero skips, including the isolated PostgreSQL 18 lifecycle and CPU inference. The original server started with optional dependencies omitted. The offline Des Moines browser run exercised the canvas, zoom, a four-foot wall purchase for $95,000, 101 flood updates and the results modal with no exceptions. With native dependencies restored the original WebGL starter smoke passed. Health responded 200 and internal optimizer, data and weight paths responded 404. The missing-package check also produced a deterministic shortlist of 32 verified pairs with no inference attribution.

- `backend/strategist/` adds `simulation.mjs`, `candidates.mjs`, `features.mjs`, `inference.mjs` and `optimizer.mjs`.
- `ai/` adds `generate_dataset.mjs`, `train.py`, `export_model.py`, `check_inference.mjs`, `benchmark.mjs` and `requirements.txt`.
- `ai/artifacts/` contains `strategist.pt`, `strategist.xml`, `strategist.bin`, `model_metadata.json`, `dataset_stats.json`, `training_metrics.json`, `parity_vectors.json`, `python_parity.json` and `node_inference.json`.
- `test/` adds `m2a-fixtures.json`, `simulation.test.mjs` and `strategist.test.mjs`. The existing `server.test.js` also checks private asset paths.
- `package.json` and `package-lock.json` add the optional native dependency and the test entry points. `.gitignore` excludes regenerated data and Python caches.
- This report, `AI_MODEL_CARD.md`, `M2B_BENCHMARK_RESULTS.csv` and [AI_SETUP.md](AI_SETUP.md) document results and reproduction commands.
