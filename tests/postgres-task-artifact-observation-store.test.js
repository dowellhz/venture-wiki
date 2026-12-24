"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresTaskArtifactObservationStore } = require("../storage/postgres/task-artifacts/postgres-task-artifact-observation-store.js");
const { parseArgs } = require("../scripts/inspect-radar-model-budgets.js");
const row = task_id => ({ task_id, max_artifact_bytes: 100, max_task_bytes: 1000, max_artifacts: 10,
  used_bytes: 300, used_count: 3, used_bindings: 4, payload_count: 1, payload_bytes: 100, payload_column_bytes: 60,
  binding_count: 4, missing_payload_bindings: 2, unbound_payload_count: 0, observed_at: "now" });
test("artifact inspection distinguishes charged capacity from retained bytes and never returns contents", async () => {
  let args;
  const store = createPostgresTaskArtifactObservationStore({ query: async (...input) => { args = input; return { rows: [row("a"), row("b")] }; } });
  const page = await store.readTaskArtifactObservations({ limit: 1, afterTaskId: "cursor'" });
  assert.deepEqual(args[1], ["cursor'", 2, "radar-model-budget-v1"]);
  assert.match(args[0], /^WITH owner_page AS MATERIALIZED/);
  assert.doesNotMatch(args[0], /\b(DELETE|UPDATE|INSERT)\b/);
  assert.equal(page.records[0].remainingBytes, 700);
  assert.equal(page.records[0].retainedPayloadBytes, 100);
  assert.equal(page.records[0].missingPayloadBindings, 2);
  assert.equal(page.records[0].budgetRecord.present, false);
  assert.equal(page.records[0].payload, undefined);
  assert.equal(page.nextTaskId, "a");
  assert.equal(page.snapshotScope, "single-statement");
});
test("invalid pages stop before IO and corrupt or empty storage is not reported as healthy zero usage", async () => {
  let reads = 0;
  const store = createPostgresTaskArtifactObservationStore({ query: async () => { reads++; return { rows: [{ ...row("bad"), used_bytes: null }] }; } });
  assert.equal((await store.readTaskArtifactObservations({ limit: 101 })).ok, false);
  assert.equal(reads, 0);
  const page = await store.readTaskArtifactObservations();
  assert.equal(page.invalidRecords, 1);
  assert.equal(page.records[0].remainingBytes, undefined);
  assert.deepEqual((await createPostgresTaskArtifactObservationStore({ query: async () => ({ rows: [] }) }).readTaskArtifactObservations()).records, []);
});
test("artifact CLI uses explicit read-only mode and bounded pages", () => {
  assert.deepEqual(parseArgs(["--artifacts", "--limit", "2"]), { limit: 2, afterTaskId: "", artifacts: true });
  for (const args of [["--artifacts", "--limit", "101"], ["--artifacts", "--artifacts"], ["--artifacts", "--delete"]]) assert.throws(() => parseArgs(args));
});
