"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createPostgresPipelineCheckpointStore, assertPipelineLeaseWithQuery, recordPipelineEffectWithQuery
} = require("../storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js");

test("pipeline checkpoint store claims renews and releases an exact lease", async () => {
  const calls = [];
  const store = createPostgresPipelineCheckpointStore({
    query: async (sql, params) => {
      calls.push({ sql, params });
      if (/RETURNING data, revision/.test(sql)) return { rows: [{ data: { stage: "" }, revision: "1" }] };
      if (/RETURNING revision/.test(sql)) return { rows: [{ revision: "2" }] };
      if (/RETURNING task_id/.test(sql)) return { rows: [{ task_id: "task_1" }] };
      return { rows: [] };
    }
  });
  const claim = await store.claimPipelineCheckpoint("task_1", { inputRevision: "i1" }, {
    leaseId: "lease_1", leaseDurationMs: 5000
  });
  const write = await store.writePipelineCheckpoint("task_1", { stage: "collect" }, {
    leaseId: "lease_1", leaseDurationMs: 5000
  });
  const released = await store.releasePipelineCheckpoint("task_1", { leaseId: "lease_1" });
  assert.equal(claim.revision, 1);
  assert.equal(write.revision, 2);
  assert.equal(released, true);
  assert.match(calls[0].sql, /status <> 'completed'/);
  assert.match(calls[0].sql, /lease_expires_at <= now\(\)/);
  assert.match(calls[1].sql, /lease_id = \$2 AND lease_expires_at > now\(\)/);
  assert.deepEqual(calls[2].params, ["task_1", "lease_1", "completed"]);
});

test("checkpoint SQL never allows lease-free overwrite or completed-state regression", async () => {
  const statements = [];
  const store = createPostgresPipelineCheckpointStore({ query: async (sql) => { statements.push(sql); return { rows: [] }; } });
  const write = await store.writePipelineCheckpoint("existing", { stage: "failed" });
  assert.equal(write.conflict, true);
  assert.match(statements[0], /ON CONFLICT \(task_id\) DO NOTHING/);
  await store.writePipelineCheckpoint("existing", {}, { leaseId: "owner", expectedRevision: 2 });
  assert.match(statements[1], /status <> 'completed'/);
  assert.match(statements[1], /revision = \$12/);
  await store.releasePipelineCheckpoint("existing", { leaseId: "old", status: "failed" });
  assert.match(statements[2], /lease_expires_at > now\(\)/);
  assert.match(statements[2], /status <> 'completed' OR \$3 = 'completed'/);
});

test("publication fencing refuses a missing or expired lease inside the transaction", async () => {
  await assert.rejects(assertPipelineLeaseWithQuery(async (sql) => {
    assert.match(sql, /FOR UPDATE/);
    return { rows: [] };
  }, { taskId: "pipeline", leaseId: "old" }), { code: "conflict" });
});

test("checkpoint retention only deletes expired completed unleased rows", async () => {
  const store = createPostgresPipelineCheckpointStore({ query: async (sql) => {
    assert.match(sql, /status = 'completed' AND expires_at < now\(\)/);
    assert.match(sql, /FOR UPDATE SKIP LOCKED/);
    assert.match(sql, /namespace <> 'radar-model-budget-v1'/);
    assert.match(sql, /task_id NOT LIKE 'radar-model-budget-v1:%'/);
    return { rows: [{ task_id: "expired" }] };
  } });
  assert.equal((await store.cleanupPipelineCheckpoints()).deleted, 1);
});

test("generic checkpoint writes cannot enter dedicated radar budget or recovery namespaces", async () => {
  const query = async () => assert.fail("reserved identity must be rejected before SQL");
  const store = createPostgresPipelineCheckpointStore({ query });
  for (const namespace of ["radar-source-retry-v1", "radar-evidence-source-v1", "radar-model-budget-v1", "radar-job-recovery-v1"]) {
    for (const [id, meta] of [[`${namespace}:owned`, { leaseId: "lease" }], ["ordinary", { leaseId: "lease", namespace }]]) {
      for (const action of [
        () => store.claimPipelineCheckpoint(id, {}, meta),
        () => store.writePipelineCheckpoint(id, {}, meta),
        () => store.releasePipelineCheckpoint(id, meta),
        () => store.renewPipelineCheckpoint(id, meta)
      ]) await assert.rejects(action(), { code: "PIPELINE_CHECKPOINT_DEDICATED_OWNER" });
    }
    const lease = { taskId: `${namespace}:owned`, leaseId: "lease" };
    await assert.rejects(assertPipelineLeaseWithQuery(query, lease), { code: "PIPELINE_CHECKPOINT_DEDICATED_OWNER" });
    await assert.rejects(recordPipelineEffectWithQuery(query, lease, "publish", {}), { code: "PIPELINE_CHECKPOINT_DEDICATED_OWNER" });
  }
});

test("generic updates also verify the stored namespace instead of trusting caller metadata", async () => {
  const statements = [];
  const query = async sql => { statements.push(sql); return { rows: [] }; };
  const store = createPostgresPipelineCheckpointStore({ query });
  await store.claimPipelineCheckpoint("legacy-key", {}, { leaseId: "lease" });
  await store.writePipelineCheckpoint("legacy-key", {}, { leaseId: "lease" });
  await store.releasePipelineCheckpoint("legacy-key", { leaseId: "lease" });
  await store.renewPipelineCheckpoint("legacy-key", { leaseId: "lease" });
  await assert.rejects(assertPipelineLeaseWithQuery(query, { taskId: "legacy-key", leaseId: "lease" }), { code: "conflict" });
  await recordPipelineEffectWithQuery(query, { taskId: "legacy-key", leaseId: "lease" }, "publish", {});
  for (const sql of statements) assert.match(sql, /namespace NOT IN \('radar-source-retry-v1', 'radar-evidence-source-v1', 'radar-model-budget-v1', 'radar-job-recovery-v1', 'index-model-budget-v1', 'index-model-budget-binding-v1'\)/);
});

test("pipeline checkpoint store exposes a lease conflict without overwriting data", async () => {
  const store = createPostgresPipelineCheckpointStore({ query: async () => ({ rows: [] }) });
  const result = await store.writePipelineCheckpoint("task_1", { stage: "research" }, { leaseId: "stale" });
  assert.equal(result.ok, false);
  assert.equal(result.conflict, true);
});
