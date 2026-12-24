"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeAnalysisResume,
  mergeFactAuditIntoQuality
} = require("../industry-prospectus/prospectus-workflow-analysis-state.js");

test("prospectus workflow analysis state normalizes resumable reports", () => {
  const resumed = normalizeAnalysisResume({
    report: "  # 招股书报告  ",
    threadId: " thread-1 ",
    externalSources: [{ url: "https://example.com" }]
  });

  assert.equal(resumed.ok, true);
  assert.equal(resumed.report, "# 招股书报告");
  assert.equal(resumed.threadId, "thread-1");
  assert.equal(resumed.externalSources.length, 1);
  assert.equal(resumed.resumed, true);
});

test("prospectus workflow analysis state keeps warnings and blocks high-risk findings", () => {
  const merged = mergeFactAuditIntoQuality({ ok: true, warnings: ["原提示"] }, {
    ok: false,
    findings: [{ severity: "medium", problem: "需补证" }],
    blockingFindings: [{ severity: "high", problem: "收入数字冲突" }]
  });

  assert.equal(merged.ok, false);
  assert.match(merged.reason, /收入数字冲突/u);
  assert.deepEqual(merged.warnings, ["原提示", "需补证"]);
});
