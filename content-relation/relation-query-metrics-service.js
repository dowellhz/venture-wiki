"use strict";

function createRelationQueryMetricsService({
  sampleCapacity = 256,
  now = () => Date.now()
} = {}) {
  const capacity = positiveInteger(sampleCapacity, 256);
  const operations = Object.create(null);

  async function measure(operation, task) {
    const startedAt = now();
    try {
      const result = await task();
      record(operation, Math.max(0, now() - startedAt), result?.ok === false ? "failure" : "success");
      return result;
    } catch (error) {
      record(operation, Math.max(0, now() - startedAt), "failure");
      throw error;
    }
  }

  function snapshot() {
    return {
      generatedAt: now(),
      sampleCapacity: capacity,
      operations: Object.fromEntries(Object.entries(operations).map(([name, state]) => [
        name,
        {
          requests: state.requests,
          successes: state.successes,
          failures: state.failures,
          latencyMs: latencySnapshot(state.latencies)
        }
      ]))
    };
  }

  function record(operation, durationMs, outcome) {
    const name = String(operation || "unknown");
    const state = operations[name] || { requests: 0, successes: 0, failures: 0, latencies: [] };
    state.requests += 1;
    state[outcome === "success" ? "successes" : "failures"] += 1;
    if (state.latencies.length >= capacity) state.latencies.shift();
    state.latencies.push(durationMs);
    operations[name] = state;
  }

  return { measure, snapshot };
}

function latencySnapshot(values = []) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    p50: percentile(sorted, 0.5),
    p95: percentile(sorted, 0.95),
    p99: percentile(sorted, 0.99),
    max: sorted.at(-1) || 0
  };
}

function percentile(sorted, rate) {
  if (!sorted.length) return 0;
  return sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * rate) - 1)];
}

function positiveInteger(value, fallback) {
  const number = Math.floor(Number(value));
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

module.exports = {
  createRelationQueryMetricsService,
  latencySnapshot
};
