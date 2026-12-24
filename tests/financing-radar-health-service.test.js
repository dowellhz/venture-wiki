"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { buildFinancingRadarHealth } = require("../radar-company/financing-radar-health-service.js");

test("radar health identifies stale scans and material semantic backlog", () => {
  const health = buildFinancingRadarHealth({
    activeCandidates: 10,
    semanticPending: 6,
    autoIngestFailed: 0,
    manualReview: 0
  }, {
    status: "succeeded",
    finishedAt: "2026-08-15T00:00:00.000Z"
  }, {
    enabled: "1",
    intervalHours: "6"
  }, new Date("2026-08-17T00:00:00.000Z"));

  assert.equal(health.status, "degraded");
  assert.deepEqual(health.reasons.map((item) => item.code), ["scan_stale", "semantic_backlog_high"]);
});

test("radar health treats a failed latest scan as critical", () => {
  const health = buildFinancingRadarHealth({}, { status: "failed" }, { enabled: "0" });
  assert.equal(health.status, "critical");
  assert.equal(health.reasons[0].code, "latest_scan_failed");
});

test("successful scans and zero recent failures do not hide unresolved historical candidates", () => {
  const health = buildFinancingRadarHealth({ unresolvedTerminalFailures: 32, recentAutoIngestFailed: 0 },
    { status: "succeeded" }, { enabled: "0" });
  assert.equal(health.status, "degraded");
  assert.equal(health.reasons[0].code, "unresolved_terminal_failures");
  assert.match(health.reasons[0].detail, /32/);
});

test("radar health reports recent failures but ignores historical failure totals", () => {
  const historical = buildFinancingRadarHealth({
    autoIngestFailed: 13,
    recentAutoIngestFailed: 0
  }, { status: "succeeded", finishedAt: "2026-08-17T00:00:00.000Z" }, {
    enabled: "0"
  }, new Date("2026-08-17T01:00:00.000Z"));
  const recent = buildFinancingRadarHealth({
    autoIngestFailed: 13,
    recentAutoIngestFailed: 1
  }, { status: "succeeded", finishedAt: "2026-08-17T00:00:00.000Z" }, {
    enabled: "0"
  }, new Date("2026-08-17T01:00:00.000Z"));

  assert.equal(historical.status, "healthy");
  assert.equal(recent.status, "degraded");
  assert.equal(recent.reasons[0].code, "recent_terminal_failures_present");
});
