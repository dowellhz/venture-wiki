"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createUsCompanyDiscoverySourceHealthService,
  extractHttpStatus,
  retryAt,
  sourceAdaptiveIntervalMs
} = require("../us-company/discovery-source-health-service.js");

test("source health circuit breaker skips a source until its retry time", () => {
  const service = createUsCompanyDiscoverySourceHealthService({
    now: () => "2026-07-19T00:00:00.000Z"
  });
  assert.equal(service.shouldRun({ id: "feed" }, [{
    sourceId: "feed",
    nextRetryAt: "2026-07-19T00:15:00.000Z"
  }]), false);
  assert.equal(service.shouldRun({ id: "other" }, []), true);
});

test("source health keeps bounded failure details for operational diagnosis", async () => {
  const rows = [];
  const service = createUsCompanyDiscoverySourceHealthService({
    store: { recordDiscoverySourceHealth: async (row) => rows.push(row) },
    now: () => "2026-07-19T00:00:00.000Z"
  });
  await service.record({ id: "feed", type: "rss", url: "https://example.test/feed" }, {
    ok: false,
    error: "403 Forbidden",
    previousConsecutiveFailures: 2
  }, 25);

  assert.equal(rows[0].error, "403 Forbidden");
  assert.equal(rows[0].httpStatus, 403);
  assert.equal(rows[0].nextRetryAt, "2026-07-19T01:00:00.000Z");
  assert.equal(extractHttpStatus("network timeout"), 0);
});

test("source health retry uses bounded exponential delay", () => {
  assert.equal(retryAt(1, () => "2026-07-19T00:00:00.000Z"), "2026-07-19T00:15:00.000Z");
  assert.equal(retryAt(2, () => "2026-07-19T00:00:00.000Z"), "2026-07-19T00:30:00.000Z");
});

test("source health reduces cadence for noisy tier-2 feeds without disabling them", () => {
  const source = { id: "noisy", type: "rss", sourceTier: "tier2", sourceStrength: "medium" };
  const record = {
    sourceId: "noisy",
    acceptedEventCount: 1,
    rejectedEventCount: 99,
    lastRunAt: "2026-07-19T00:00:00.000Z"
  };
  const insideCadence = createUsCompanyDiscoverySourceHealthService({
    now: () => "2026-07-19T12:00:00.000Z"
  });
  const afterCadence = createUsCompanyDiscoverySourceHealthService({
    now: () => "2026-07-20T00:01:00.000Z"
  });

  assert.equal(sourceAdaptiveIntervalMs(source, record), 24 * 60 * 60 * 1000);
  assert.equal(insideCadence.shouldRun(source, [record]), false);
  assert.equal(afterCadence.shouldRun(source, [record]), true);
  assert.equal(insideCadence.shouldRun({ ...source, sourceTier: "tier1", sourceStrength: "strong" }, [record]), true);
});
