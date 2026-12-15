"""Convert the FP32 linear layers via ONNX and check the saved IR against PyTorch."""
import json
import tempfile
from pathlib import Path

import numpy as np
import onnx
import openvino as ov
import torch
from onnx import TensorProto, helper, numpy_helper

from train import ART, examples, network, save_json, tensors


def export(model, width):
    nodes, weights = [], []
    source = "features"
    for i, layer in enumerate(model):
        name = f"layer{i}"
        if isinstance(layer, torch.nn.Linear):
            w, b = name + "_W", name + "_b"
            weights.extend([numpy_helper.from_array(layer.weight.detach().numpy().T.copy(), w),
                            numpy_helper.from_array(layer.bias.detach().numpy(), b)])
            nodes.append(helper.make_node("MatMul", [source, w], [name + "_mm"]))
            nodes.append(helper.make_node("Add", [name + "_mm", b], [name]))
        else:
            assert isinstance(layer, torch.nn.ReLU)
            nodes.append(helper.make_node("Relu", [source], [name]))
        source = name
    graph = helper.make_graph(nodes, "strategist",
                              [helper.make_tensor_value_info("features", TensorProto.FLOAT, ["N", width])],
                              [helper.make_tensor_value_info(source, TensorProto.FLOAT, ["N", 2])], weights)
    proto = helper.make_model(graph, opset_imports=[helper.make_opsetid("", 17)], ir_version=9)
    onnx.checker.check_model(proto)
    with tempfile.TemporaryDirectory() as folder:
        path = str(Path(folder) / "strategist.onnx")
        onnx.save(proto, path)
        ir = ov.convert_model(path)
        ov.save_model(ir, str(ART / "strategist.xml"), compress_to_fp16=False)


def main():
    torch.set_num_threads(1)
    meta = json.loads((ART / "model_metadata.json").read_text())
    width = len(meta["encodedOrder"])
    model = network(width)
    model.load_state_dict(torch.load(ART / "strategist.pt", weights_only=True))
    model.eval()
    export(model, width)
    rows = examples()["test"]
    x, _ = tensors(rows, meta)
    with torch.no_grad():
        expected = model(x).numpy()
    core = ov.Core()
    saved = core.read_model(str(ART / "strategist.xml"))
    compiled = core.compile_model(saved, "CPU", {"INFERENCE_PRECISION_HINT": "f32"})
    actual = compiled([x.numpy()])[0]
    error = np.abs(actual - expected)
    np.testing.assert_allclose(actual, expected, rtol=0, atol=1e-5)
    stats = {"rows": len(x), "maxAbsNormalized": float(error.max()),
             "meanAbsNormalized": float(error.mean()), "openvino": ov.__version__}
    print(stats)
    save_json("python_parity.json", stats)
    # A compact cross-runtime regression set from both held-out scenarios.
    indices = np.linspace(0, len(rows) - 1, 64, dtype=int)
    save_json("parity_vectors.json", [{"x": rows[i]["x"], "normalized": expected[i].tolist()} for i in indices])


if __name__ == "__main__":
    main()
