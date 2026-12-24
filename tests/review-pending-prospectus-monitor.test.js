"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { renderBackendProgress } = require("../frontend/review-pending-view.js");

test("pending view renders prospectus metrics and a compact cross-stage timeline", () => {
  const html = renderBackendProgress({
    backendProgress: [
      {
        stage: "prospectus-agentic-search",
        message: "补证完成",
        detail: "8 项成功",
        updatedAt: "2026-07-22T00:01:00.000Z",
        monitor: { kind: "prospectus", activity: "external_search", totalQueries: 8, completedQueries: 8, acceptedSourceCount: 5 }
      },
      {
        stage: "prospectus-evidence-dossier",
        message: "证据档案完成",
        updatedAt: "2026-07-22T00:02:00.000Z",
        monitor: { kind: "prospectus", activity: "evidence_dossier", claimCount: 7, evidenceCount: 12 }
      },
      {
        stage: "prospectus-fact-audit",
        status: "warning",
        message: "发现阻断问题",
        updatedAt: "2026-07-22T00:03:00.000Z",
        monitor: { kind: "prospectus", activity: "fact_audit", checkedCount: 9, findingCount: 2, blockingFindingCount: 1 }
      },
      {
        stage: "prospectus-analysis-repair",
        message: "正在修复",
        updatedAt: "2026-07-22T00:04:00.000Z",
        monitor: { kind: "prospectus", activity: "analysis_repair", repairAttempt: 1, phaseLabel: "网页检索", elapsedSeconds: 125 }
      }
    ]
  }, escapeHtml);

  assert.match(html, /招股书分析监控/);
  assert.match(html, /补证：8\/8，可用 5/);
  assert.match(html, /证据：7 项主张 \/ 12 条证据/);
  assert.match(html, /事实审计：2 项发现 \/ 1 项阻断/);
  assert.match(html, /修复轮次：1/);
  assert.match(html, /本阶段：2 分 5 秒/);
  assert.match(html, /外部补证/);
  assert.match(html, /报告修复/);
});

function escapeHtml(value) {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
