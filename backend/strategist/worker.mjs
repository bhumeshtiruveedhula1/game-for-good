import { parentPort } from "node:worker_threads";
import { evaluatePool, recommendations } from "./optimizer.mjs";
import {
  StrategistValidationError,
  formatStrategistResponse,
  reconstructSnapshot,
  validateAnalyzeRequest,
} from "./validator.mjs";

if (!parentPort) {
  throw new Error("worker.mjs must run inside a Node.js worker_threads Worker.");
}

parentPort.on("message", async message => {
  const { requestId, payload } = message || {};
  const startedAt = performance.now();

  try {
    const validated = validateAnalyzeRequest(payload);
    const { snapshot } = reconstructSnapshot(validated);
    const useModel = validated.engine === "openvino";

    const pool = await evaluatePool(snapshot, validated.spendingCap, validated.objective, {
      method: useModel ? "neural" : "additive",
    });

    if (!useModel) {
      pool.failure = "validation_quality";
    } else if (!pool.counts.pairs) {
      pool.failure = "no_legal_pairs";
    }

    const baseRecommendations = recommendations(pool, validated.objective);
    const elapsedMs = performance.now() - startedAt;

    const result = formatStrategistResponse({
      validated,
      snapshot,
      pool,
      baseRecommendations,
      elapsedMs,
    });

    parentPort.postMessage({ requestId, ok: true, result });
  } catch (err) {
    if (err instanceof StrategistValidationError) {
      parentPort.postMessage({
        requestId,
        ok: false,
        status: err.status,
        code: err.code,
        error: err.message,
        details: err.details ?? null,
      });
      return;
    }

    parentPort.postMessage({
      requestId,
      ok: false,
      status: 500,
      code: "STRATEGIST_INTERNAL_ERROR",
      error: "Strategy computation failed.",
    });
  }
});
