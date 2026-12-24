"use strict";

function renderModelEvaluationReport(report = {}) {
  const summary = report.summary || {};
  const lines = [
    "Model Evaluation Workbench",
    "==========================",
    `Result: ${report.ok ? "PASS" : "FAIL"}`,
    `Suites: ${summary.suiteCount || 0}, case runs: ${summary.caseRunCount || 0}, pass rate: ${percent(summary.passRate)}`,
    `Average score: ${percent(summary.averageScore)}, tokens/case run: ${summary.averageTokensPerCaseRun || 0}`,
    `Token usage: ${summary.usage?.totalTokens || 0} (${summary.usage?.calls || 0} calls)`,
    `Tool calls: ${summary.tools?.calls || 0}, errors: ${summary.tools?.errors || 0}`,
    ""
  ];
  for (const suite of report.suites || []) {
    lines.push(`${suite.ok ? "PASS" : "FAIL"} ${suite.id}`);
    lines.push(`  pass rate: ${percent(suite.passRate)}, score: ${percent(suite.averageScore)}, iterations: ${suite.iterations}`);
    lines.push(`  tokens: ${suite.usage?.totalTokens || 0}, average duration: ${Math.round(suite.averageDurationMs || 0)}ms`);
    for (const item of suite.cases || []) {
      lines.push(`  ${item.passRate === 1 ? "PASS" : "FAIL"} ${item.caseId} — pass ${percent(item.passRate)}, stability ${percent(item.stabilityRate)}`);
      for (const failure of item.failures || []) lines.push(`    - ${failure.id}: ${failure.reason}`);
    }
    for (const error of suite.executionErrors || []) lines.push(`  - iteration ${error.iteration}: ${error.message}`);
    lines.push("");
  }
  if (report.comparison?.gates?.length) {
    lines.push("Regression gates");
    for (const item of report.comparison.gates) {
      lines.push(`  ${item.passed ? "PASS" : "FAIL"} ${item.id}: actual=${item.actual}, required=${item.required}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

function percent(value) {
  return `${Math.round(Number(value || 0) * 100)}%`;
}

module.exports = { renderModelEvaluationReport };
