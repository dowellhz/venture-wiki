"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { buildFinancingRadarStatusMetrics: buildMetrics } = require("../radar-company/financing-radar-status-metrics.js");

test("financing radar metrics expose the actionable workflow funnel", () => {
  const metrics = buildMetrics([
    { semanticNormalization: { status: "pending" }, workflow: { stage: "semantic_pending", outcome: "blocked" } },
    { workflow: { stage: "draft_recoverable", outcome: "blocked" } },
    { workflow: { stage: "published", outcome: "published" }, autoIngestStatus: "succeeded" },
    { workflow: { stage: "archived", outcome: "archived" } }
  ]);

  assert.equal(metrics.activeCandidates, 2);
  assert.equal(metrics.historicalCandidates, 2);
  assert.equal(metrics.semanticPending, 1);
  assert.equal(metrics.draftRecoverable, 1);
  assert.equal(metrics.published, 1);
  assert.equal(metrics.archived, 1);
});

test("financing radar metrics exclude terminal history from semantic backlog", () => {
  const metrics = buildMetrics([{
    semanticNormalization: { status: "warning" },
    workflow: { stage: "terminal_failed", outcome: "failed" },
    autoIngestStatus: "failed",
    updatedAt: "2020-01-01T00:00:00.000Z"
  }]);

  assert.equal(metrics.semanticPending, 0);
  assert.equal(metrics.autoIngestFailed, 1);
  assert.equal(metrics.recentAutoIngestFailed, 0);
  assert.equal(metrics.unresolvedTerminalFailures, 1);
});

test("unresolved failure count excludes published, archived and blocked candidates", () => {
  const metrics = buildMetrics([
    ...["published", "archived", "blocked"].map(outcome => ({ autoIngestStatus: "failed", workflow: { outcome } })),
    { autoIngestStatus: "failed", status: "已归档" },
    { workflow: { outcome: "failed" } },
    { autoIngestStatus: "failed" }
  ]);
  assert.equal(metrics.unresolvedTerminalFailures, 2);
});
