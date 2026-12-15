import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import path from "node:path";

const dir = path.resolve(import.meta.dirname, "../../ai/artifacts");
const require = createRequire(import.meta.url);
let service;

export function encode(rows, schema) {
  const data = new Float32Array(rows.length * schema.encodedOrder.length);
  let offset = 0;
  const categories = Object.entries(schema.categories);
  for (const x of rows) {
    for (const [i, key] of schema.numeric.entries()) {
      if (!Number.isFinite(x[key])) throw TypeError("Invalid numeric feature " + key);
      data[offset++] = (x[key] - schema.inputs.mean[i]) / schema.inputs.scale[i];
    }
    for (const [key, vocab] of categories) {
      if (typeof x[key] !== "string") throw TypeError("Invalid category " + key);
      for (const value of vocab) data[offset++] = Number(value === x[key]);
    }
  }
  if (offset !== data.length) throw Error("Feature width mismatch");
  return data;
}

async function compile() {
  const { addon: ov } = require("openvino-node");
  const schema = JSON.parse(readFileSync(path.join(dir, "model_metadata.json"), "utf8"));
  const core = new ov.Core();
  const availableDevices = core.getAvailableDevices();
  const cpu = core.getProperty("CPU", "FULL_DEVICE_NAME");
  const t0 = performance.now();
  const model = await core.readModel(path.join(dir, "strategist.xml"));
  const t1 = performance.now();
  const compiled = await core.compileModel(model, "CPU", { INFERENCE_PRECISION_HINT: "f32" });
  const t2 = performance.now();
  const request = compiled.createInferRequest();
  const input = compiled.inputs[0].anyName;
  const output = compiled.outputs[0].anyName;
  const width = schema.encodedOrder.length;
  const info = { runtime: "OpenVINO", device: "CPU", cpu, availableDevices,
    executionDevices: compiled.getProperty("EXECUTION_DEVICES"), loadMs: t1 - t0, compileMs: t2 - t1 };

  function inferNormalized(buffer) {
    const n = buffer.length / width;
    if (!Number.isInteger(n) || n < 1) throw RangeError("Invalid batch size");
    request.setTensor(input, new ov.Tensor(ov.element.f32, [n, width], buffer));
    request.infer();
    const values = Float32Array.from(request.getTensor(output).data);
    if (values.length !== n * 2 || !values.every(Number.isFinite)) throw Error("Invalid model output");
    return values;
  }

  function predict(rows) {
    if (!rows.length) return [];
    const values = inferNormalized(encode(rows, schema));
    const { mean, scale } = schema.outputs;
    return rows.map((_, i) => ({
      damageInteraction: values[i * 2] * scale[0] + mean[0],
      populationInteraction: values[i * 2 + 1] * scale[1] + mean[1],
    }));
  }
  return { info, schema, predict, inferNormalized };
}

// The optional native binding is only resolved when inference is requested.
export function getInferenceService() {
  return service ??= compile();
}
