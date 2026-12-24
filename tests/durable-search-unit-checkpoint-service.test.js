"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createDurableSearchUnitCheckpointService
} = require("../shared/durable-search-unit-checkpoint-service.js");

function fixture({ failSave = false, maxAttempts = 2 } = {}) {
  let units = {};
  const service = createDurableSearchUnitCheckpointService({
    readUnits: () => units,
    persistUnits: async next => {
      if (failSave) throw new Error("storage unavailable");
      units = structuredClone(next);
    },
    compact: value => ({ value: value.value }),
    maxUnits: 2,
    maxAttempts,
    maxBytes: 4096,
    errorCode: "SEARCH_BUDGET_EXHAUSTED",
    invalidCode: "SEARCH_CHECKPOINT_INVALID",
    limitCode: "SEARCH_CHECKPOINT_LIMIT",
    label: "测试搜索",
    now: () => "2026-09-30T00:00:00.000Z"
  });
  return { service, units: () => structuredClone(units) };
}

test("durable search units coalesce live calls and restore only confirmed compact results", async () => {
  const { service, units } = fixture();
  let calls = 0;
  const action = async () => ({ value: ++calls, discarded: "large transient field" });
  const [first, concurrent] = await Promise.all([
    service.run({ provider: "test", query: "same" }, action),
    service.run({ provider: "test", query: "same" }, action)
  ]);
  assert.deepEqual(first, { value: 1 });
  assert.deepEqual(concurrent, first);
  assert.equal(calls, 1);
  assert.equal(Object.values(units())[0].status, "completed");
  assert.deepEqual(await service.run({ provider: "test", query: "same" }, action), first);
  assert.equal(calls, 1);
});

test("durable search units never dispatch after an unconfirmed reservation", async () => {
  const { service } = fixture({ failSave: true });
  let calls = 0;
  await assert.rejects(service.run({ query: "blocked" }, async () => { calls += 1; }), /storage unavailable/);
  assert.equal(calls, 0);
});

test("durable search units retain failed attempts and stop at the cumulative limit", async () => {
  const { service } = fixture({ maxAttempts: 1 });
  let calls = 0;
  await assert.rejects(service.run({ query: "retry" }, async () => {
    calls += 1;
    throw new Error("HTTP 503");
  }), /HTTP 503/);
  await assert.rejects(
    service.run({ query: "retry" }, async () => { calls += 1; }),
    error => error.code === "SEARCH_BUDGET_EXHAUSTED"
  );
  assert.equal(calls, 1);
});
