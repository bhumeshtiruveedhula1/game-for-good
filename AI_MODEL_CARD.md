# FloodGame pair-interaction model

**Training labels come from FloodGame’s simplified educational inundation model. They are not validated real-world flood forecasts.** Use the artifact only to explore the six game maps. It has no evidence of validity for emergency planning, engineering, insurance or public spending.

## Decision

Keep additive shortlisting and exact simulator verification as the default. On Cedar Rapids validation, the neural model increased damage MAE from $1,391.30 to $1,605.25 and exposure MAE from 0.105 to 0.163 people. Mean top-10 recall fell from 100% to 81.7%. Both methods recovered the same exact best pair in every validation pool and objective. The CPU model remains available through `recommend(..., {useModel:true})` for comparisons. The selected weights and preprocessing use no Des Moines fitting or model selection.

## What the network estimates

Each example has two distinct barrier sites at Manhattan distance one or two, ordered by canonical action ID. Floodwalls are four feet and sandbags three feet. Each output estimates a signed residual.

```text
damageInteraction     = pair avoided damage − A avoided damage − B avoided damage
populationInteraction = pair exposure reduction − A exposure reduction − B exposure reduction
```

Add each estimate to the corresponding two exact single-action effects. Critical-building counts in the initial ranking use the sum of the two individual reductions. Exact simulation supplies all final counts, costs and ratios. The network never sees actual pair outcomes as inputs.

Each of the 56 raw fields is listed in `ai/artifacts/model_metadata.json`. Each action contributes 25 M2A pre-action fields and two exact individual effects. Distance and total incremental cost complete the pair. Inputs include map and state identifiers, terrain, current inundation, neighborhood statistics, buildings, population and defenses. Training-only means and population standard deviations normalize 46 numeric columns and two targets, with unit scale for constants. Ten categorical fields use sorted training-only vocabularies. Unseen categories, including the held-out cities, have all-zero indicator blocks. The encoded width is 108.

## Data and fitting

The seed-42 generator sampled 2,000 distinct candidate IDs from each clean and partially defended city state. Sampling favors wet, blockable sites and flooded buildings, with other wet and dry controls. It uses no pair labels. Partial snapshots contain four legal placements on distinct exposed buildings. The known Des Moines barrier closure is excluded from both held-out pools. Partitioning is by city. Repeated locations across defensive states are related examples.

| Split | Cities | Rows | Damage residual − / 0 / + | Exposure residual − / 0 / + |
|---|---|---:|---:|---:|
| Train | Iowa City, Davenport, Greenville, St. Bernard Parish | 16,000 | 12 / 15,964 / 24 | 12 / 15,961 / 27 |
| Validation | Cedar Rapids | 4,000 | 4 / 3,979 / 17 | 4 / 3,979 / 17 |
| Test | Des Moines | 4,000 | 0 / 3,932 / 68 | 0 / 3,932 / 68 |

The 9,618-parameter FP32 PyTorch network has hidden widths 64, 32 and 16 with ReLU activations and a linear two-output layer. Training used seed 42, Adam at 0.001, batches of 256 and Huber loss on normalized targets. Maximum duration was 50 epochs with patience five. Cedar Rapids loss selected epoch 18. Training stopped at epoch 23.

| Partition | Normalized Huber | Damage MAE | Exposure MAE |
|---|---:|---:|---:|
| Training | 0.037933 | $835.17 | 0.100 |
| Validation | 0.066279 | $1,605.25 | 0.163 |
| Held-out test | 0.182158 | $3,536.12 | 0.443 |

## Held-out interpretation

On 4,000 Des Moines pairs, additive MAE was $3,139.58 and 0.370 people. Neural top-10 recall averaged 76.7%, compared with 83.3% for additive. Both shortlists covered 93.3% of exact top-ten IDs and found the exact winning pair for each objective in both states. No useful neural advantage was established. See `M2B_BENCHMARK_RESULTS.csv` for each measurement.

Only 36 training rows had a nonzero damage interaction. The sparse labels, single test city, two states, correlated neighboring pairs and sampling bias all limit interpretation. ID-based recall penalizes reordered ties. The shortlist can miss joint benefits when both individual effects are zero. Exact verification guarantees the reported simulator outcome for each returned action set, with no guarantee of a global optimum.

## Artifacts

`strategist.pt` contains the best state dictionary. `strategist.xml` and `strategist.bin` are dynamic-batch OpenVINO IR with FP32 weights and no quantization. `model_metadata.json` defines the preprocessing shared by Python and Node. The normalized parity checks, example vectors, training history and dataset statistics are alongside these files. Follow `AI_SETUP.md` to reproduce the run.
