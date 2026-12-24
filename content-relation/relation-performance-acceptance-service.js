"use strict";

const DEFAULT_OPERATIONS = Object.freeze(["entity", "graph", "report_matches"]);

function evaluateRelationPerformance(metrics = {}, options = {}) {
  const minimumSamples = positiveInteger(options.minimumSamples, 30);
  const maximumP95Ms = positiveInteger(options.maximumP95Ms, 1000);
  const maximumFailureRate = boundedRate(options.maximumFailureRate, 0.02);
  const operationNames = normalizeOperations(options.operations);
  const measured = metrics.operations || {};
  const operations = {};
  for (const name of operationNames) {
    operations[name] = evaluateOperation(measured[name], {
      minimumSamples,
      maximumP95Ms,
      maximumFailureRate
    });
  }
  return {
    ok: true,
    ready: Object.values(operations).every((item) => item.ready),
    thresholds: { minimumSamples, maximumP95Ms, maximumFailureRate },
    operations
  };
}

function evaluateOperation(operation = {}, thresholds) {
  const requests = nonNegativeInteger(operation.requests);
  const failures = nonNegativeInteger(operation.failures);
  const samples = nonNegativeInteger(operation.latencyMs?.samples);
  const p95 = nonNegativeNumber(operation.latencyMs?.p95);
  const failureRate = requests > 0 ? Number((failures / requests).toFixed(4)) : 0;
  const gates = {
    enoughSamples: samples >= thresholds.minimumSamples,
    p95WithinLimit: samples > 0 && p95 <= thresholds.maximumP95Ms,
    failureRateWithinLimit: requests > 0 && failureRate <= thresholds.maximumFailureRate
  };
  return {
    ready: Object.values(gates).every(Boolean),
    requests,
    failures,
    failureRate,
    latencyMs: { samples, p95 },
    gates
  };
}

function normalizeOperations(value) {
  const values = Array.isArray(value)
    ? value
    : String(value || "").split(",");
  const normalized = Array.from(new Set(values
    .map((item) => String(item || "").trim())
    .filter(Boolean)));
  return normalized.length ? normalized : [...DEFAULT_OPERATIONS];
}

function positiveInteger(value, fallback) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function nonNegativeInteger(value) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) && number >= 0 ? number : 0;
}

function nonNegativeNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function boundedRate(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.min(number, 1)) : fallback;
}

module.exports = {
  DEFAULT_OPERATIONS,
  evaluateRelationPerformance
};
