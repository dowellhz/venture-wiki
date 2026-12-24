"use strict";

function buildRemediationQualityReport(execution = {}) {
  const quality = execution.quality || null;
  const operations = buildOperationReports(execution);
  return {
    decision: quality?.decision || "",
    passed: Boolean(quality?.passed),
    beforeScore: average(operations.map((item) => item.originalScore)),
    afterScore: average(operations.map((item) => item.generatedScore)),
    delta: average(operations.map((item) => item.delta)),
    failures: Array.isArray(quality?.failures) ? quality.failures.slice() : [],
    acceptedOperationPaths: Array.isArray(quality?.acceptedOperationPaths) ? quality.acceptedOperationPaths.slice() : [],
    operations
  };
}

function buildOperationReports(execution = {}) {
  const qualityOperations = execution.quality?.comparison?.operationQuality || [];
  const patchOperations = execution.patch?.operations || [];
  const patchByPath = new Map(patchOperations.map((operation) => [operation.path, operation]));
  return qualityOperations.map((operationQuality) => {
    const patchOperation = patchByPath.get(operationQuality.path) || {};
    return {
      path: operationQuality.path || patchOperation.path || "",
      before: patchOperation.before || execution.originalValue || "",
      after: patchOperation.after || execution.generatedCandidate?.after || "",
      originalScore: roundScore(operationQuality.originalScore),
      generatedScore: roundScore(operationQuality.generatedScore),
      delta: roundScore(operationQuality.delta),
      decision: operationQuality.decision || "",
      failures: Array.isArray(operationQuality.failures) ? operationQuality.failures.slice() : [],
      sourceRefs: Array.isArray(patchOperation.sourceRefs) ? patchOperation.sourceRefs.slice() : []
    };
  });
}

function average(values = []) {
  const numbers = values.map(Number).filter((value) => Number.isFinite(value));
  if (!numbers.length) return 0;
  return roundScore(numbers.reduce((sum, value) => sum + value, 0) / numbers.length);
}

function roundScore(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return Math.round(number * 1000) / 1000;
}

module.exports = {
  buildRemediationQualityReport,
  buildOperationReports
};
