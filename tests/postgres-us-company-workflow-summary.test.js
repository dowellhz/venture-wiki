"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { readUsCompanyWorkflowGroups } = require("../storage/postgres/us-company/postgres-us-company-workflow-summary.js");
const { summarizeCandidateWorkflowGroups } = require("../us-company/candidate-status-projection.js");

test("global workflow summary counts each radar candidate once independently of displayed page", async () => {
  const groups = await readUsCompanyWorkflowGroups(async (sql) => {
    assert.match(sql, /GROUP BY projection/);
    return { rows: [
      { projection: { status: "auto_publish_ready", ingestStatus: "failed", ingestAttempts: 2 }, count: 13 },
      { projection: { status: "auto_publish_ready", ingestStatus: "running" }, count: 1, oldest_at: "2026-09-07T00:00:00Z" },
      { projection: { status: "auto_publish_ready" }, count: 1 },
      { projection: { status: "published_new" }, count: 9 }
    ] };
  });
  const summary = summarizeCandidateWorkflowGroups(groups, {}, Date.parse("2026-09-07T01:00:00Z"));
  assert.equal(summary.total, 24);
  assert.equal(summary.counts.ready, 1);
  assert.equal(summary.counts.budget_exhausted, 13);
  assert.equal(summary.oldestPendingAgeMs, 3600000);
});
