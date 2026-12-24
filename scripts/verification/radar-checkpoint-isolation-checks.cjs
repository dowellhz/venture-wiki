"use strict";
const assert = require("node:assert/strict");
const { writeStdout } = require("../../shared/cli-output.js");
const { createPostgresPipelineCheckpointStore, assertPipelineLeaseWithQuery, recordPipelineEffectWithQuery
} = require("../../storage/postgres/knowledge-operations/postgres-pipeline-checkpoint-store.js");

async function verifyCheckpointIsolation({ query }) {
  const store = createPostgresPipelineCheckpointStore({ query });
  for (const namespace of ["radar-model-budget-v1", "radar-job-recovery-v1"]) {
    const id = `legacy-unprefixed-${namespace}`;
    const data = { preservedBudget: 19, attempts: 3 };
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints
      (task_id, namespace, owner_id, status, lease_id, lease_expires_at, data)
      VALUES ($1, $2, 'protected-owner', 'running', 'test-lease', clock_timestamp()+interval '5 minutes', $3::jsonb)`,
    [id, namespace, JSON.stringify(data)]);
    assert.equal(await store.claimPipelineCheckpoint(id, {}, { leaseId: "test-lease" }), null);
    assert.equal((await store.writePipelineCheckpoint(id, {}, { leaseId: "test-lease" })).ok, false);
    assert.equal(await store.releasePipelineCheckpoint(id, { leaseId: "test-lease" }), false);
    assert.equal((await store.renewPipelineCheckpoint(id, { leaseId: "test-lease" })).ok, false);
    await assert.rejects(assertPipelineLeaseWithQuery(query, { taskId: id, leaseId: "test-lease" }), { code: "conflict" });
    await recordPipelineEffectWithQuery(query, { taskId: id, leaseId: "test-lease" }, "published", { id: "must-not-save" });
    const row = (await query("SELECT data, namespace, status FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [id])).rows[0];
    assert.deepEqual(row, { data, namespace, status: "running" });
  }
  const expired = [
    ["expired-budget-legacy", "radar-model-budget-v1"],
    ["radar-model-budget-v1:mislabelled", "pipeline"],
    ["expired-ordinary-checkpoint", "pipeline"]
  ];
  for (const [id, namespace] of expired) {
    await query(`INSERT INTO wiki_pipeline_stage_checkpoints (task_id, namespace, status, expires_at, data)
      VALUES ($1, $2, 'completed', clock_timestamp()-interval '1 day', '{"spentCalls":19}'::jsonb)`, [id, namespace]);
  }
  await store.cleanupPipelineCheckpoints({ limit: 1000 });
  for (const [id, namespace] of expired) {
    const rows = (await query("SELECT data FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1", [id])).rows;
    if (id === "expired-ordinary-checkpoint") assert.equal(rows.length, 0);
    else assert.deepEqual(rows[0].data, { spentCalls: 19 }, `${namespace} ledger must survive cleanup`);
  }
  writeStdout("PASS generic checkpoint APIs cannot claim or overwrite dedicated radar rows; retention preserves budget ledgers even when expired or mislabelled");
}

module.exports = { verifyCheckpointIsolation };
