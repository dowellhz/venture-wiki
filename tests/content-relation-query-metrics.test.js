"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createRelationQueryMetricsService,
  latencySnapshot
} = require("../content-relation/relation-query-metrics-service.js");

test("relation query metrics records bounded success and failure latency samples", async () => {
  let now = 0;
  const metrics = createRelationQueryMetricsService({
    sampleCapacity: 2,
    now: () => now
  });

  await metrics.measure("entity", async () => {
    now = 10;
    return { ok: true };
  });
  await metrics.measure("entity", async () => {
    now = 30;
    return { ok: false };
  });
  await metrics.measure("entity", async () => {
    now = 60;
    return { ok: true };
  });
  const snapshot = metrics.snapshot().operations.entity;

  assert.equal(snapshot.requests, 3);
  assert.equal(snapshot.successes, 2);
  assert.equal(snapshot.failures, 1);
  assert.equal(snapshot.latencyMs.samples, 2);
  assert.equal(snapshot.latencyMs.p95, 30);
});

test("relation latency snapshot calculates p50 and p95", () => {
  assert.deepEqual(latencySnapshot([40, 10, 20, 30]), {
    samples: 4,
    p50: 20,
    p95: 40,
    p99: 40,
    max: 40
  });
});
