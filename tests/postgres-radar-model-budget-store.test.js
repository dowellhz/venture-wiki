"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPostgresRadarModelBudgetStore } = require("../storage/postgres/radar/postgres-radar-model-budget-store.js");

const identity = { taskId: "task", candidateKey: "candidate", jobId: "job", leaseId: "lease" };
test("budget reads classify structured connection failures without treating unknown errors as temporary", async () => {
  for (const code of ["57P01", "ECONNRESET", "08006", "42501", "42703", "unknown"]) {
    const error = Object.assign(new Error("storage failed"), { code });
    const store = createPostgresRadarModelBudgetStore({ withClient: async () => { throw error; } });
    if (["57P01", "ECONNRESET", "08006"].includes(code)) {
      const result = await store.readRadarModelBudget(identity);
      assert.equal(result.code, "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE");
      assert.equal(result.causeCode, code);
      assert.equal(result.retryable, true);
      assert.equal(result.checkpoint, undefined, "read failure must not synthesize an empty budget");
    } else await assert.rejects(store.readRadarModelBudget(identity), error);
  }
});
function fixture({ binding = "job", existing = null, expires = false, writeError = false } = {}) {
  const calls = [];
  let fences = 0;
  const client = { query: async (sql, params) => {
    calls.push({ sql, params });
    if (sql.includes("execution_owner")) return { rows: ++fences > 1 && expires ? [] : [{ id: "job" }] };
    if (sql.includes("SELECT data FROM wiki_financing_radar_candidates")) return {
      rows: [{ data: { autoIngestTaskId: "task", autoIngestJobId: binding } }]
    };
    if (sql.includes("SELECT data, revision")) return { rows: existing ? [existing] : [] };
    if (sql.includes("INSERT INTO wiki_pipeline") || sql.includes("UPDATE wiki_pipeline")) {
      if (writeError) throw new Error("storage failed");
      return { rows: [{ revision: 1 }] };
    }
    return { rows: [] };
  } };
  return { store: createPostgresRadarModelBudgetStore({ withClient: fn => fn(client) }), calls };
}

test("budget read verifies current execution, candidate binding and post-lock expiry", async () => {
  const { store, calls } = fixture();
  const result = await store.readRadarModelBudget(identity);
  assert.equal(result.ok, true);
  assert.equal(result.checkpoint, null);
  assert.equal(result.revision, null);
  assert.equal(calls.filter(call => call.sql.includes("execution_owner")).length, 2);
  assert.equal(calls.at(-1).sql, "COMMIT");
  assert.equal((await fixture({ binding: "other-job" }).store.readRadarModelBudget(identity)).ok, false);
  assert.equal((await fixture({ expires: true }).store.readRadarModelBudget(identity)).code, "JOB_EXECUTION_LEASE_LOST");
});

test("budget writes reject stale revisions and cross-candidate ledger ownership", async () => {
  const existing = { revision: 2, data: {}, owner_id: "candidate", namespace: "radar-model-budget-v1" };
  const { store, calls } = fixture({ existing });
  assert.equal((await store.writeRadarModelBudget(identity, { taskId: "task" }, { expectedRevision: 1 })).conflict, true);
  assert.equal(calls.some(call => call.sql.includes("UPDATE wiki_pipeline")), false);
  assert.equal((await fixture({ existing: { ...existing, owner_id: "other" } }).store.readRadarModelBudget(identity)).conflict, true);
});

test("budget initialization is insert-only and storage errors roll back", async () => {
  const { store, calls } = fixture();
  assert.equal((await store.writeRadarModelBudget(identity, { taskId: "task" })).revision, 1);
  assert.match(calls.find(call => call.sql.includes("INSERT INTO")).sql, /ON CONFLICT \(task_id\) DO NOTHING/);
  const failed = fixture({ writeError: true });
  await assert.rejects(failed.store.writeRadarModelBudget(identity, { taskId: "task" }), /storage failed/);
  assert.equal(failed.calls.at(-1).sql, "ROLLBACK");
});

test("retired budget cannot be overwritten even with its exact current revision", async () => {
  const { store, calls } = fixture({ existing: { revision: 5, namespace: "radar-model-budget-v1", owner_id: "candidate",
    data: { kind: "retired-model-budget", taskId: "task" } } });
  const result = await store.writeRadarModelBudget(identity, { taskId: "task", calls: [] }, { expectedRevision: 5 });
  assert.equal(result.code, "RADAR_MODEL_BUDGET_RETIRED");
  assert.equal(calls.some(call => call.sql.includes("UPDATE wiki_pipeline")), false);
});


test("artifact access rechecks budget retirement on an already created store", async () => {
  const existing = { revision: 5, namespace: "radar-model-budget-v1", owner_id: "candidate",
    data: { taskId: "task", calls: [] } };
  const { store, calls } = fixture({ existing });
  const requestKey = "a".repeat(64);
  assert.deepEqual(await store.findRadarModelArtifact(identity, requestKey), { ok: true, found: false });
  existing.data = { kind: "retired-model-budget", version: 2, taskId: "task" };
  calls.length = 0;
  for (const execute of [
    () => store.findRadarModelArtifact(identity, requestKey),
    () => store.readRadarModelArtifact(identity, { kind: "task-artifact-v1", taskId: "task", digest: requestKey, bytes: 2 }),
    () => store.writeRadarModelArtifact(identity, {}, { requestKey })
  ]) {
    const result = await execute();
    assert.equal(result.ok, false);
    assert.equal(result.code, "RADAR_MODEL_BUDGET_RETIRED");
    assert.equal(result.retryable, false);
    assert.equal(result.found, undefined, "retirement must not become a cache miss and trigger regeneration");
  }
  assert.equal(calls.some(call => call.sql.includes("wiki_task_artifact")), false,
    "retired execution must not read payload, create owner, bind request or consume capacity");
  const observed = await store.readRadarModelBudget(identity);
  assert.equal(observed.checkpoint.kind, "retired-model-budget", "retirement remains inspectable");
});
