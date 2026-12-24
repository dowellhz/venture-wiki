"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createSearchEngineCircuitBreaker } = require("../browser-search/search-engine-circuit-breaker.js");
const { createEmptySearchResultError, createSearchEngineHttpError } = require("../browser-search/search-engine-error.js");

test("circuit breaker degrades, suspends and recovers through a probe", async () => {
  let now = 1000;
  const breaker = createSearchEngineCircuitBreaker({
    engine: "bing",
    now: () => now,
    failureThreshold: 2,
    suspendMs: { network_error: 100 }
  });
  await assert.rejects(() => breaker.execute(async () => { throw new Error("connection reset"); }), /connection reset/);
  assert.equal(breaker.status().status, "degraded");
  await assert.rejects(() => breaker.execute(async () => { throw new Error("connection reset again"); }), /connection reset again/);
  assert.equal(breaker.status().status, "suspended");
  await assert.rejects(() => breaker.execute(async () => "blocked"), /suspended until/);
  now += 101;
  assert.equal(breaker.status().status, "probing");
  assert.equal(await breaker.execute(async () => "ok"), "ok");
  assert.equal(breaker.status().status, "healthy");
});

test("circuit breaker immediately suspends rate limits but ignores empty results", async () => {
  let now = 1000;
  const breaker = createSearchEngineCircuitBreaker({ engine: "brave", now: () => now, suspendMs: { rate_limited: 50 } });
  await assert.rejects(() => breaker.execute(async () => { throw createEmptySearchResultError("brave"); }), /no organic results/);
  assert.equal(breaker.status().status, "healthy");
  await assert.rejects(() => breaker.execute(async () => { throw createSearchEngineHttpError("brave", 429); }), /HTTP 429/);
  assert.equal(breaker.status().status, "suspended");
  now += 51;
  assert.equal(breaker.status().status, "probing");
});

test("circuit breaker permits an explicit controlled probe before suspension expires", async () => {
  const breaker = createSearchEngineCircuitBreaker({ engine: "bing", suspendMs: { rate_limited: 60000 } });
  await assert.rejects(() => breaker.execute(async () => { throw createSearchEngineHttpError("bing", 429); }));
  assert.equal(breaker.status().status, "suspended");
  assert.equal(await breaker.probe(async () => "recovered"), "recovered");
  assert.equal(breaker.status().status, "healthy");
});

test("circuit breaker can disable automatic suspension while preserving failure state", async () => {
  const breaker = createSearchEngineCircuitBreaker({ engine: "brave", enabled: false, failureThreshold: 1 });
  await assert.rejects(() => breaker.execute(async () => { throw createSearchEngineHttpError("brave", 429); }));
  assert.equal(breaker.status().status, "degraded");
  assert.equal(breaker.status().lastFailureCode, "rate_limited");
  assert.equal(breaker.status().automaticSuspensionEnabled, false);
  assert.equal(await breaker.execute(async () => "still runs"), "still runs");
});
