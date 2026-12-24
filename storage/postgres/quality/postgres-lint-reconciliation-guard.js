"use strict";
const { Result } = require("../../../shared/result.js");

async function lockLintReconciliation(client, lease, namespace) {
  if (lease === undefined) return Result.ok({ fenced: false });
  const key = namespace === "fact-audit-reconciliation-v1" ? "published"
    : namespace === "remediation-reconciliation-v1" ? "open-findings" : "";
  if (!key || lease?.taskId !== `${namespace}:${key}` || typeof lease.leaseId !== "string" || !lease.leaseId.trim()) return denied();
  const result = await client.query(`WITH lint_coordinator AS MATERIALIZED (
    SELECT task_id,namespace,owner_type,owner_id,status,lease_id,lease_expires_at
    FROM wiki_pipeline_stage_checkpoints WHERE task_id=$1 FOR UPDATE
  ) SELECT task_id FROM lint_coordinator WHERE namespace=$2 AND owner_type='coordination' AND owner_id=$3
    AND status IN ('running','waiting') AND lease_id=$4 AND lease_expires_at > clock_timestamp()`,
  [lease.taskId, namespace, key, lease.leaseId]);
  return result.rows?.length ? Result.ok({ fenced: true }) : denied();
}
function denied() {
  return Result.fail("质量任务自动对账租约已失效或身份不符", { code: "LINT_RECONCILIATION_LEASE_LOST" });
}
module.exports = { lockLintReconciliation };
