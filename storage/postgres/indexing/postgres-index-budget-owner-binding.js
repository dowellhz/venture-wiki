"use strict";
const { Result } = require("../../../shared/result.js");
const { INDEX_MODEL_BUDGET_BINDING_NAMESPACE: namespace } = require("../../../shared/pipeline-checkpoint-contract.js");
const { indexBudgetTargetTaskId } = require("../../../ingest/material/index-model-budget-identity.js");

async function bindIndexBudgetOwnerWithClient(client, identity, ledgerKey, { allowCreate = false } = {}) {
  const key = `${namespace}:${indexBudgetTargetTaskId(identity.targetKind, identity.targetId)}`;
  const expected = { version: 1, targetKind: identity.targetKind, targetId: identity.targetId,
    ownerKind: identity.ownerKind, candidateKey: identity.candidateKey || "", taskId: identity.taskId, ledgerKey };
  const ownerType = `index_${identity.targetKind}`;
  let row = (await client.query(`SELECT data,owner_type,owner_id,namespace FROM wiki_pipeline_stage_checkpoints
    WHERE task_id=$1 FOR UPDATE`, [key])).rows?.[0];
  if (!row && allowCreate) {
    row = (await client.query(`INSERT INTO wiki_pipeline_stage_checkpoints
      (task_id,namespace,owner_type,owner_id,status,design_version,data,revision)
      VALUES($1,$2,$3,$4,'completed','1',$5::jsonb,1)
      ON CONFLICT(task_id) DO NOTHING RETURNING data,owner_type,owner_id,namespace`,
    [key, namespace, ownerType, identity.targetId, JSON.stringify(expected)])).rows?.[0];
  }
  if (!row || row.namespace !== namespace || row.owner_type !== ownerType || row.owner_id !== identity.targetId
    || Object.keys(expected).some(field => row.data?.[field] !== expected[field])) {
    return Result.fail("索引目标预算归属缺失或已变化，保留原账本并核对迁移", {
      code: "INDEX_MODEL_BUDGET_OWNER_CHANGED", conflict: true, retryable: false
    });
  }
  return Result.ok({ binding: row.data });
}
module.exports = { bindIndexBudgetOwnerWithClient };
