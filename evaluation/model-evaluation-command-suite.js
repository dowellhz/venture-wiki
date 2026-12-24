"use strict";

function createCommandEvaluationSuite({ id, execute }) {
  if (typeof execute !== "function") throw new Error(`Evaluation suite ${id || "unknown"} requires execute()`);
  return {
    id,
    async run(context = {}) {
      const report = await execute(context);
      return normalizeKnownEvaluationReport(id, report);
    }
  };
}

function normalizeKnownEvaluationReport(suiteId, report = {}) {
  const results = (Array.isArray(report.results) ? report.results : []).map((result, index) => {
    const passed = result.passed === true;
    return {
      caseId: result.caseId || result.id || `case-${index + 1}`,
      passed,
      score: readScore(suiteId, result, passed),
      failures: result.failures || result.after?.failures || [],
      metrics: result.metrics || {},
      usage: result.usage,
      tools: result.tools,
      outputFingerprint: result.outputFingerprint
    };
  });
  return {
    ok: report.ok !== false && results.every((result) => result.passed),
    usage: report.usage,
    tools: report.tools,
    results
  };
}

function readScore(suiteId, result, passed) {
  if (Number.isFinite(Number(result.score))) return Number(result.score);
  if (suiteId === "content-quality" && Number.isFinite(Number(result.after?.score))) return Number(result.after.score);
  return passed ? 1 : 0;
}

module.exports = {
  createCommandEvaluationSuite,
  normalizeKnownEvaluationReport
};
