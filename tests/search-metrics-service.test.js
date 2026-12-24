"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { SearchEngineError } = require("../browser-search/search-engine-error.js");
const { createSearchMetricsService } = require("../browser-search/search-metrics-service.js");

test("search metrics records bounded latency, failures and result contributions", async () => {
  let now = 100;
  const metrics = createSearchMetricsService({ engines: ["bing"], sampleCapacity: 2, now: () => now });
  await metrics.measure("bing", async () => { now = 110; return { results: [{}, {}] }; });
  await assert.rejects(metrics.measure("bing", async () => { now = 130; throw new SearchEngineError("captcha", "challenge"); }));
  await metrics.measure("bing", async () => { now = 150; return { results: [] }; });
  metrics.recordAggregation([{ engines: ["bing"] }], [{ engines: ["bing"] }]);

  const snapshot = metrics.snapshot().engines.bing;
  assert.equal(snapshot.requests, 3);
  assert.equal(snapshot.successes, 2);
  assert.equal(snapshot.successRate, 0.6667);
  assert.equal(snapshot.emptyResults, 1);
  assert.equal(snapshot.failureCodes.captcha, 1);
  assert.equal(snapshot.latencyMs.samples, 2);
  assert.equal(snapshot.rawResults, 2);
  assert.equal(snapshot.retainedResults, 1);
  assert.equal(snapshot.finalContributions, 1);
  assert.equal(snapshot.circuitBreaks, 1);
  assert.equal(snapshot.lastRecoveryAt, 150);
});

test("search metrics exposes active requests while an operation is pending", async () => {
  let finish;
  const metrics = createSearchMetricsService({ engines: ["bing"] });
  const pending = metrics.measure("bing", () => new Promise((resolve) => { finish = resolve; }));
  assert.equal(metrics.snapshot().engines.bing.activeRequests, 1);
  finish({ results: [] });
  await pending;
  assert.equal(metrics.snapshot().engines.bing.activeRequests, 0);
});
