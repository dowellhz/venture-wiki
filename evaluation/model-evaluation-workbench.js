"use strict";

const { createHash } = require("node:crypto");
const { normalizeTokenUsage } = require("../shared/token-usage-service.js");

async function runModelEvaluationWorkbench({
  suites = [],
  repeat = 1,
  baseline = null,
  thresholds = {},
  now = () => new Date(),
  monotonicNow = () => Date.now()
} = {}) {
  const normalizedRepeat = clampRepeat(repeat);
  const startedAt = now().toISOString();
  const suiteReports = [];
  for (const suite of suites) {
    suiteReports.push(await runSuite({ suite, repeat: normalizedRepeat, monotonicNow }));
  }
  const summary = summarizeSuites(suiteReports);
  const comparison = compareWithBaseline(summary, baseline?.summary, {
    ...thresholds,
    minPassRate: thresholds.minPassRate ?? 1
  });
  const executionOk = suiteReports.every((suite) => suite.executionErrors.length === 0);
  return {
    schemaVersion: 1,
    kind: "model-evaluation-workbench",
    ok: executionOk && comparison.ok,
    startedAt,
    finishedAt: now().toISOString(),
    repeat: normalizedRepeat,
    summary,
    comparison,
    suites: suiteReports
  };
}

async function runSuite({ suite, repeat, monotonicNow }) {
  const suiteId = String(suite?.id || "evaluation-suite").trim();
  const iterations = [];
  const executionErrors = [];
  for (let iteration = 1; iteration <= repeat; iteration += 1) {
    const started = monotonicNow();
    try {
      const raw = await suite.run({ iteration, repeat });
      iterations.push(normalizeIterationReport(suiteId, raw, {
        iteration,
        durationMs: Math.max(0, monotonicNow() - started)
      }));
    } catch (error) {
      const message = error?.message || String(error);
      executionErrors.push({ iteration, message });
      iterations.push(normalizeIterationReport(suiteId, {
        ok: false,
        results: [{ caseId: "__suite__", passed: false, failures: [{ id: "execution", reason: message }] }]
      }, {
        iteration,
        durationMs: Math.max(0, monotonicNow() - started)
      }));
    }
  }
  return summarizeSuite(suiteId, iterations, executionErrors);
}

function normalizeIterationReport(suiteId, report = {}, { iteration = 1, durationMs = 0 } = {}) {
  const rawResults = Array.isArray(report.results) ? report.results : [];
  const results = rawResults.map((result, index) => normalizeCaseResult(result, index));
  const usage = summarizeUsage([
    report.usage,
    ...results.map((result) => result.usage)
  ]);
  const tools = summarizeTools([
    report.tools,
    ...results.map((result) => result.tools)
  ]);
  return {
    suiteId,
    iteration,
    ok: report.ok !== false && results.every((result) => result.passed),
    durationMs: nonNegativeNumber(report.durationMs, durationMs),
    usage,
    tools,
    results
  };
}

function normalizeCaseResult(result = {}, index = 0) {
  const passed = result.passed === true;
  const score = boundedScore(result.score, passed ? 1 : 0);
  const failures = (Array.isArray(result.failures) ? result.failures : [])
    .map((failure) => ({
      id: String(failure?.id || "failure"),
      reason: String(failure?.reason || failure?.message || "evaluation failed")
    }));
  const fingerprintPayload = result.outputFingerprint || result.fingerprint || {
    passed,
    score,
    failures,
    metrics: result.metrics || {}
  };
  return {
    caseId: String(result.caseId || result.id || `case-${index + 1}`),
    passed,
    score,
    failures,
    metrics: result.metrics && typeof result.metrics === "object" ? result.metrics : {},
    usage: summarizeUsage([result.usage]),
    tools: summarizeTools([result.tools]),
    outputFingerprint: stableFingerprint(fingerprintPayload)
  };
}

function summarizeSuite(suiteId, iterations, executionErrors) {
  const caseRuns = iterations.flatMap((iteration) => iteration.results.map((result) => ({
    ...result,
    iteration: iteration.iteration
  })));
  const byCase = new Map();
  for (const result of caseRuns) {
    if (!byCase.has(result.caseId)) byCase.set(result.caseId, []);
    byCase.get(result.caseId).push(result);
  }
  const cases = Array.from(byCase.entries()).map(([caseId, results]) => summarizeCase(caseId, results));
  const passedRuns = caseRuns.filter((result) => result.passed).length;
  return {
    id: suiteId,
    ok: executionErrors.length === 0 && passedRuns === caseRuns.length,
    iterations: iterations.length,
    caseRunCount: caseRuns.length,
    passedRuns,
    failedRuns: caseRuns.length - passedRuns,
    passRate: ratio(passedRuns, caseRuns.length),
    averageScore: average(caseRuns.map((result) => result.score)),
    averageDurationMs: average(iterations.map((iteration) => iteration.durationMs)),
    usage: summarizeUsage(iterations.map((iteration) => iteration.usage)),
    tools: summarizeTools(iterations.map((iteration) => iteration.tools)),
    executionErrors,
    cases
  };
}

function summarizeCase(caseId, results) {
  const passedRuns = results.filter((result) => result.passed).length;
  const fingerprintCounts = new Map();
  for (const result of results) {
    fingerprintCounts.set(result.outputFingerprint, (fingerprintCounts.get(result.outputFingerprint) || 0) + 1);
  }
  const mostCommonFingerprintCount = Math.max(0, ...fingerprintCounts.values());
  return {
    caseId,
    runs: results.length,
    passedRuns,
    passRate: ratio(passedRuns, results.length),
    averageScore: average(results.map((result) => result.score)),
    stabilityRate: ratio(mostCommonFingerprintCount, results.length),
    uniqueOutputCount: fingerprintCounts.size,
    usage: summarizeUsage(results.map((result) => result.usage)),
    tools: summarizeTools(results.map((result) => result.tools)),
    failures: dedupeFailures(results.flatMap((result) => result.failures))
  };
}

function summarizeSuites(suites = []) {
  const caseRunCount = suites.reduce((sum, suite) => sum + suite.caseRunCount, 0);
  const passedRuns = suites.reduce((sum, suite) => sum + suite.passedRuns, 0);
  const weightedScore = suites.reduce((sum, suite) => sum + suite.averageScore * suite.caseRunCount, 0);
  return {
    suiteCount: suites.length,
    caseRunCount,
    passedRuns,
    failedRuns: caseRunCount - passedRuns,
    passRate: ratio(passedRuns, caseRunCount),
    averageScore: caseRunCount ? round(weightedScore / caseRunCount) : 0,
    averageTokensPerCaseRun: caseRunCount
      ? round(summarizeUsage(suites.map((suite) => suite.usage)).totalTokens / caseRunCount)
      : 0,
    usage: summarizeUsage(suites.map((suite) => suite.usage)),
    tools: summarizeTools(suites.map((suite) => suite.tools))
  };
}

function compareWithBaseline(current = {}, baseline = null, thresholds = {}) {
  const gates = [];
  const minPassRate = finiteOrNull(thresholds.minPassRate);
  if (minPassRate != null) gates.push(gate("min-pass-rate", current.passRate >= minPassRate, current.passRate, minPassRate));
  if (baseline && typeof baseline === "object") {
    const maxPassRateDrop = finiteOrDefault(thresholds.maxPassRateDrop, 0);
    const maxScoreDrop = finiteOrDefault(thresholds.maxScoreDrop, 0);
    gates.push(gate(
      "baseline-pass-rate",
      current.passRate + maxPassRateDrop >= Number(baseline.passRate || 0),
      current.passRate,
      Number(baseline.passRate || 0) - maxPassRateDrop
    ));
    gates.push(gate(
      "baseline-average-score",
      current.averageScore + maxScoreDrop >= Number(baseline.averageScore || 0),
      current.averageScore,
      Number(baseline.averageScore || 0) - maxScoreDrop
    ));
    const maxTokenIncreaseRatio = finiteOrNull(thresholds.maxTokenIncreaseRatio);
    const baselineTokens = Number(baseline.averageTokensPerCaseRun || 0);
    if (maxTokenIncreaseRatio != null && baselineTokens > 0) {
      gates.push(gate(
        "baseline-token-growth",
        current.averageTokensPerCaseRun <= baselineTokens * (1 + maxTokenIncreaseRatio),
        current.averageTokensPerCaseRun,
        baselineTokens * (1 + maxTokenIncreaseRatio)
      ));
    }
  }
  return {
    hasBaseline: Boolean(baseline),
    ok: gates.every((item) => item.passed),
    gates
  };
}

function summarizeUsage(items = []) {
  return items.filter(Boolean).reduce((sum, item) => {
    const normalized = normalizeTokenUsage(item);
    const calls = positiveNumber(item?.calls, normalized.totalTokens || normalized.inputTokens || normalized.outputTokens ? 1 : 0);
    return {
      inputTokens: sum.inputTokens + normalized.inputTokens,
      outputTokens: sum.outputTokens + normalized.outputTokens,
      totalTokens: sum.totalTokens + normalized.totalTokens,
      calls: sum.calls + calls
    };
  }, { inputTokens: 0, outputTokens: 0, totalTokens: 0, calls: 0 });
}

function summarizeTools(items = []) {
  return items.filter(Boolean).reduce((sum, item) => ({
    calls: sum.calls + nonNegativeNumber(item.calls, 0),
    errors: sum.errors + nonNegativeNumber(item.errors, 0)
  }), { calls: 0, errors: 0 });
}

function stableFingerprint(value) {
  return createHash("sha256").update(stableStringify(value)).digest("hex").slice(0, 16);
}

function stableStringify(value) {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function dedupeFailures(failures = []) {
  const byKey = new Map();
  for (const failure of failures) byKey.set(`${failure.id}:${failure.reason}`, failure);
  return Array.from(byKey.values());
}

function gate(id, passed, actual, required) {
  return { id, passed, actual: round(actual), required: round(required) };
}

function clampRepeat(value) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.max(1, Math.min(10, parsed)) : 1;
}

function boundedScore(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.min(1, parsed)) : fallback;
}

function ratio(numerator, denominator) {
  return denominator ? round(numerator / denominator) : 0;
}

function average(values = []) {
  return values.length ? round(values.reduce((sum, value) => sum + Number(value || 0), 0) / values.length) : 0;
}

function round(value) {
  return Number(Number(value || 0).toFixed(6));
}

function nonNegativeNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
}

function positiveNumber(value, fallback = 0) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function finiteOrNull(value) {
  const parsed = Number(value);
  return value !== undefined && value !== null && value !== "" && Number.isFinite(parsed) ? parsed : null;
}

function finiteOrDefault(value, fallback) {
  const parsed = Number(value);
  return value !== undefined && value !== null && value !== "" && Number.isFinite(parsed) ? parsed : fallback;
}

module.exports = {
  compareWithBaseline,
  normalizeCaseResult,
  normalizeIterationReport,
  runModelEvaluationWorkbench,
  stableFingerprint,
  summarizeTools,
  summarizeUsage
};
