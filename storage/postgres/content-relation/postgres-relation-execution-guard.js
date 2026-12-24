"use strict";
const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { AUTHORITATIVE_ENTRY_PROJECTOR_KEYS } = require("../../../content-relation/relation-projection-service.js");

async function lockRelationExecution(client, execution, target = {}) {
  if (!execution?.taskId || !execution.executionId || !target.ownerId || !["wiki_entry", "us_company"].includes(target.ownerType) || !target.projectorKey) {
    return conflict("关系投影执行身份不完整");
  }
  const selected = await client.query(`WITH execution_owner AS MATERIALIZED (
    SELECT id, owner_type, owner_id, projector_key, status, data, lease_expires_at, execution_deadline
    FROM content_relation_projection_tasks WHERE id=$1 FOR UPDATE
  ) SELECT * FROM execution_owner WHERE status='running' AND data->>'executionId'=$2
    AND lease_expires_at > clock_timestamp() AND execution_deadline > clock_timestamp()`,
  [execution.taskId, execution.executionId]);
  const row = selected.rows?.[0];
  const permitted = row?.projector_key === target.projectorKey
    || (row?.projector_key === "authoritative_entry_v1" && AUTHORITATIVE_ENTRY_PROJECTOR_KEYS.includes(target.projectorKey));
  if (!row || row.owner_type !== target.ownerType || row.owner_id !== target.ownerId || !permitted) {
    return conflict("关系投影已失租、被接管或目标不符");
  }
  return Result.ok({ row });
}

async function withRelationExecutionTransaction(store, execution, target, action) {
  return store.withClient(client => withTransaction(client, async (tx, { rollback }) => {
    if (!execution) return action(tx, { rollback });
    const owned = await lockRelationExecution(tx, execution, target);
    if (!owned.ok) return rollback(owned);
    if (target.ownerType === "wiki_entry") {
      if (!target.ownerUpdatedAt) return rollback(conflict("关系投影缺少来源版本"));
      const source = await tx.query(`SELECT id FROM wiki_entries
        WHERE id=$1 AND updated_at=$2::timestamptz FOR SHARE`, [target.ownerId, target.ownerUpdatedAt]);
      if (!source.rows?.length) return rollback(conflict("关系投影来源已变化或删除"));
    }
    if (target.ownerType === "us_company") {
      if (!target.ownerUpdatedAt) return rollback(conflict("海外关系投影缺少来源版本"));
      const source = await tx.query(`SELECT id FROM wiki_us_companies
        WHERE id=$1 AND updated_at=$2::timestamptz FOR SHARE`, [target.ownerId, target.ownerUpdatedAt]);
      if (!source.rows?.length) return rollback(conflict("海外关系投影来源已变化或删除"));
      const funding = await tx.query(`SELECT source_revision FROM wiki_us_company_projections
        WHERE company_id=$1 AND projection_type='funding' FOR SHARE`, [target.ownerId]);
      if ((funding.rows?.[0]?.source_revision ?? null) !== target.fundingRevision) {
        return rollback(conflict("海外关系投影融资版本已变化"));
      }
    }
    const before = await lockRelationExecution(tx, execution, target);
    if (!before.ok) return rollback(before);
    const result = await action(tx, { rollback });
    if (result?.ok === false) return rollback(result);
    const after = await lockRelationExecution(tx, execution, target);
    return after.ok ? result : rollback(after);
  }));
}

function conflict(error) {
  return Result.fail(error, { code: "RELATION_PROJECTION_EXECUTION_CONFLICT", conflict: true, retryable: false });
}
module.exports = { lockRelationExecution, withRelationExecutionTransaction };
