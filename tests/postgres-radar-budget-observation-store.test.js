"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarBudgetObservationStore } = require("../storage/postgres/radar/postgres-radar-budget-observation-store.js");
const { parseArgs } = require("../scripts/inspect-radar-model-budgets.js");
test("observation is bounded and readonly, retains invalid rows, and returns a continuation cursor", async () => {
  const calls = [];
  const store = createPostgresRadarBudgetObservationStore({ query: async (...args) => {
    calls.push(args);
    return { rows: ["a", "b", "c"].map(task_id => ({ task_id, data: null, observed_at: "time" })) };
  } });
  const page = await store.readRadarModelBudgetObservations({ limit: 2, afterTaskId: "cursor'" });
  assert.equal(calls.length, 1);
  assert.match(calls[0][0], /^SELECT/);
  assert.deepEqual(calls[0][1], ["radar-model-budget-v1", "cursor'", 3]);
  assert.equal(page.nextTaskId, "b");
  assert.equal(page.invalidRecords, 2);
  assert.equal(page.records[0].code, "MODEL_BUDGET_OBSERVATION_INVALID");
  assert.equal(page.records[0].data, undefined);
  assert.equal(page.isInvoice, false);
  assert.equal(page.snapshotScope, "single-statement");
});
test("invalid query bounds fail before IO and an empty page does not claim zero historical usage", async () => {
  let reads = 0;
  const store = createPostgresRadarBudgetObservationStore({ query: async () => { reads++; return { rows: [] }; } });
  for (const limit of [0, -1, 1001, 1.5, "2"]) assert.equal((await store.readRadarModelBudgetObservations({ limit })).ok, false);
  assert.equal(reads, 0);
  const page = await store.readRadarModelBudgetObservations();
  assert.equal(page.hasMore, false);
  assert.equal(page.nextTaskId, null);
  assert.deepEqual(page.records, []);
  assert.equal(page.usage, undefined);
});
test("inspection CLI accepts bounded pages and rejects mutations or ambiguous arguments", () => {
  assert.deepEqual(parseArgs(["--limit", "2", "--after-task-id", "cursor"]), { limit: 2, afterTaskId: "cursor" });
  for (const args of [["--execute"], ["--limit", "1001"], ["--limit", "1.5"], ["--after-task-id"], ["--limit", "1", "--limit", "2"]]) {
    assert.throws(() => parseArgs(args));
  }
});
