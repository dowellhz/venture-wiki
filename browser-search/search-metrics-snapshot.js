"use strict";

function buildEngineMetricsSnapshot(state = {}, { sampleCapacity = 0 } = {}) {
  const requests = Number(state.requests) || 0;
  const successes = Number(state.successes) || 0;
  const emptyResults = Number(state.emptyResults) || 0;
  const latencies = [...(state.latencies || [])].map(Number).filter(Number.isFinite).sort((left, right) => left - right);
  return {
    requests,
    successes,
    failures: Math.max(0, requests - successes),
    successRate: ratio(successes, requests),
    emptyResults,
    emptyResultRate: ratio(emptyResults, requests),
    failureCodes: { ...(state.failureCodes || {}) },
    latencyMs: {
      p50: percentile(latencies, 0.5),
      p95: percentile(latencies, 0.95),
      p99: percentile(latencies, 0.99),
      samples: latencies.length,
      capacity: sampleCapacity
    },
    rawResults: Number(state.rawResults) || 0,
    retainedResults: Number(state.retainedResults) || 0,
    finalContributions: Number(state.finalContributions) || 0,
    activeRequests: Number(state.activeRequests) || 0,
    rejectedRequests: Number(state.rejectedRequests) || 0,
    circuitBreaks: Number(state.circuitBreaks) || 0,
    lastSuccessAt: Number(state.lastSuccessAt) || 0,
    lastFailureAt: Number(state.lastFailureAt) || 0,
    lastRecoveryAt: Number(state.lastRecoveryAt) || 0
  };
}

function percentile(sortedValues, quantile) {
  if (!sortedValues.length) return 0;
  const index = Math.max(0, Math.ceil(sortedValues.length * quantile) - 1);
  return sortedValues[Math.min(index, sortedValues.length - 1)];
}

function ratio(numerator, denominator) {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : 0;
}

module.exports = { buildEngineMetricsSnapshot, percentile, ratio };
