const path = require("node:path");
const { Worker } = require("node:worker_threads");

const DEFAULT_TIMEOUT_MS = Number(process.env.STRATEGIST_TIMEOUT_MS || 30000);
const DEFAULT_WORKER_PATH = path.join(__dirname, "worker.mjs");

class StrategistServiceError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = "StrategistServiceError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function createStrategistService({
  timeoutMs = DEFAULT_TIMEOUT_MS,
  workerPath = DEFAULT_WORKER_PATH,
  workerOptions = undefined,
} = {}) {
  let worker = null;
  let active = null;
  let nextRequestId = 1;
  let workerGenerations = 0;

  function clearActiveTimer() {
    if (active && active.timer) {
      clearTimeout(active.timer);
      active.timer = null;
    }
  }

  function discardWorker(expectedWorker) {
    if (!expectedWorker || worker !== expectedWorker) return;
    worker = null;
  }

  function ensureWorker() {
    if (worker) return worker;

    const instance = new Worker(workerPath, workerOptions);
    workerGenerations += 1;
    worker = instance;

    instance.on("message", message => {
      if (!active || !message || message.requestId !== active.requestId) return;
      const pending = active;
      active = null;
      clearActiveTimer();
      try {
        instance.unref();
      } catch {}

      if (message.ok) {
        pending.resolve(message.result);
      } else {
        pending.reject(
          new StrategistServiceError(
            message.status || 500,
            message.code || "STRATEGIST_ERROR",
            message.error || "Strategy computation failed.",
            message.details || null
          )
        );
      }
    });

    instance.on("error", () => {
      discardWorker(instance);
      if (active) {
        const pending = active;
        active = null;
        clearActiveTimer();
        pending.reject(
          new StrategistServiceError(
            503,
            "STRATEGIST_WORKER_FAILED",
            "Strategy worker encountered an unexpected error and was reset."
          )
        );
      }
    });

    instance.on("exit", code => {
      discardWorker(instance);
      if (active && !active.timedOut) {
        const pending = active;
        active = null;
        clearActiveTimer();
        pending.reject(
          new StrategistServiceError(
            503,
            "STRATEGIST_WORKER_EXITED",
            `Strategy worker exited unexpectedly (code ${code}) and will restart on the next request.`
          )
        );
      }
    });

    instance.unref();
    return instance;
  }

  async function terminateWorker() {
    const current = worker;
    worker = null;
    if (!current) return;
    try {
      await current.terminate();
    } catch {}
  }

  function analyze(payload, { timeoutMs: overrideTimeoutMs } = {}) {
    if (active) {
      return Promise.reject(
        new StrategistServiceError(
          409,
          "STRATEGIST_BUSY",
          "Strategy engine is currently processing another analysis request. Please wait and try again."
        )
      );
    }

    const effectiveTimeoutMs =
      typeof overrideTimeoutMs === "number" && Number.isFinite(overrideTimeoutMs) && overrideTimeoutMs > 0
        ? overrideTimeoutMs
        : timeoutMs;

    const instance = ensureWorker();
    const requestId = nextRequestId++;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(async () => {
        if (!active || active.requestId !== requestId) return;
        const pending = active;
        pending.timedOut = true;
        await terminateWorker();
        if (active && active.requestId === requestId) {
          active = null;
        }
        pending.reject(
          new StrategistServiceError(
            504,
            "STRATEGIST_TIMEOUT",
            `Strategy computation exceeded the ${Math.round(effectiveTimeoutMs / 1000)}s limit and the worker was restarted.`
          )
        );
      }, effectiveTimeoutMs);

      active = { requestId, resolve, reject, timer, timedOut: false };
      try {
        instance.ref();
      } catch {}
      instance.postMessage({ requestId, payload });
    });
  }

  function getStats() {
    return {
      busy: Boolean(active),
      workerAlive: Boolean(worker),
      workerGenerations,
      timeoutMs,
    };
  }

  async function shutdown() {
    if (active) {
      const pending = active;
      active = null;
      clearActiveTimer();
      pending.reject(
        new StrategistServiceError(503, "STRATEGIST_SHUTDOWN", "Strategy worker is shutting down.")
      );
    }
    await terminateWorker();
  }

  return {
    analyze,
    getStats,
    shutdown,
  };
}

module.exports = {
  createStrategistService,
  StrategistServiceError,
  DEFAULT_TIMEOUT_MS,
};
