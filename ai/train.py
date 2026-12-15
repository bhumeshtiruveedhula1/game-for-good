"""Fit the approved pair-interaction MLP using city-disjoint examples."""
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

ROOT = Path(__file__).resolve().parent
ART = ROOT / "artifacts"
TARGETS = ["damageInteraction", "populationInteraction"]
SPLITS = {"train": {"iowa_city", "davenport", "greenville", "st_bernard"},
          "validation": {"cedar_rapids"}, "test": {"des_moines"}}


def save_json(name, data):
    (ART / name).write_text(json.dumps(data, indent=2, allow_nan=False) + "\n", encoding="utf8")


def examples():
    parts = {key: [] for key in SPLITS}
    with (ROOT / "data/pairs.jsonl").open(encoding="utf8") as f:
        for line in f:
            row = json.loads(line)
            city = row["scenarioId"].split("/")[0]
            if city not in SPLITS[row["split"]] or city != row["x"]["a_city_id"] or city != row["x"]["b_city_id"]:
                raise ValueError("Invalid city split")
            parts[row["split"]].append(row)
    return parts


def scales(matrix):
    std = matrix.std(axis=0)
    return {"mean": matrix.mean(axis=0).tolist(), "scale": np.where(std > 1e-10, std, 1.).tolist()}


def fit_schema(train):
    features = [row["x"] for row in train]
    order = list(features[0])
    numeric = [k for k in order if not isinstance(features[0][k], str)]
    vocab = {k: sorted({x[k] for x in features}) for k in order if k not in numeric}
    encoded = numeric + [k + "=" + v for k, values in vocab.items() for v in values]
    return {"rawOrder": order, "numeric": numeric, "categories": vocab,
            "unknownCategory": "all-zero", "encodedOrder": encoded, "targets": TARGETS,
            "inputs": scales(np.array([[x[k] for k in numeric] for x in features], dtype=float)),
            "outputs": scales(np.array([[row["y"][k] for k in TARGETS] for row in train], dtype=float))}


def tensors(rows, meta):
    x = [row["x"] for row in rows]
    if any(list(item) != meta["rawOrder"] for item in x):
        raise ValueError("Inconsistent features")
    numeric = np.array([[item[k] for k in meta["numeric"]] for item in x], dtype=float)
    numeric = (numeric - meta["inputs"]["mean"]) / meta["inputs"]["scale"]
    one_hot = [[item[k] == v for k, vs in meta["categories"].items() for v in vs] for item in x]
    y = np.array([[row["y"][k] for k in meta["targets"]] for row in rows], dtype=float)
    y = (y - meta["outputs"]["mean"]) / meta["outputs"]["scale"]
    return torch.Tensor(np.column_stack([numeric, one_hot])), torch.Tensor(y)


def network(width):
    return nn.Sequential(nn.Linear(width, 64), nn.ReLU(), nn.Linear(64, 32), nn.ReLU(),
                         nn.Linear(32, 16), nn.ReLU(), nn.Linear(16, 2))


def main():
    torch.set_num_threads(1)
    torch.use_deterministic_algorithms(True)
    torch.manual_seed(42)
    np.random.seed(42)
    parts = examples()
    meta = fit_schema(parts["train"])
    save_json("model_metadata.json", meta)
    x, y = tensors(parts["train"], meta)
    vx, vy = tensors(parts["validation"], meta)
    model = network(x.shape[1])
    optimizer = torch.optim.Adam(model.parameters(), lr=0.001)
    loss = nn.HuberLoss()
    history = []
    best = float("inf")
    checkpoint = ART / "strategist.pt"
    for epoch in range(1, 51):
        model.train()
        for idx in torch.randperm(len(x)).split(256):
            optimizer.zero_grad()
            loss(model(x[idx]), y[idx]).backward()
            optimizer.step()
        model.eval()
        with torch.no_grad():
            val = loss(model(vx), vy).item()
            history.append({"epoch": epoch, "train": loss(model(x), y).item(), "validation": val})
        if val < best:
            best, best_epoch = val, epoch
            torch.save(model.state_dict(), checkpoint)
        elif epoch - best_epoch >= 5:
            break

    model.load_state_dict(torch.load(checkpoint, weights_only=True))
    results = {"bestEpoch": best_epoch, "epochs": epoch, "width": x.shape[1],
               "parameters": sum(p.numel() for p in model.parameters())}
    with torch.no_grad():
        for split, rows in parts.items():
            inputs, target = tensors(rows, meta)
            prediction = model(inputs)
            mae = (prediction - target).abs().double().mean(0).numpy() * meta["outputs"]["scale"]
            results[split] = {"normalizedHuber": loss(prediction, target).item(),
                              "damageMAE": mae[0], "populationMAE": mae[1]}
    print(results)
    save_json("training_metrics.json", {**results, "history": history})


if __name__ == "__main__":
    main()
