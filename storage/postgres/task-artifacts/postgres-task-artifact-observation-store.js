"use strict";
const { Result } = require("../../../shared/result.js");
const { RADAR_MODEL_BUDGET_NAMESPACE } = require("../../../shared/pipeline-checkpoint-contract.js");

function createPostgresTaskArtifactObservationStore({ query }) {
  async function readTaskArtifactObservations({ afterTaskId = "", limit = 100 } = {}) {
    if (typeof afterTaskId !== "string" || afterTaskId.length > 1024 || !Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
      return Result.fail("Invalid artifact observation page bounds", { code: "TASK_ARTIFACT_OBSERVATION_INVALID" });
    }
    const result = await query(`WITH owner_page AS MATERIALIZED (
      SELECT * FROM wiki_task_artifact_owners WHERE task_id > $1 ORDER BY task_id LIMIT $2
    ) SELECT o.*, statement_timestamp() AS observed_at,
      p.payload_count,p.payload_bytes,p.payload_column_bytes,p.unbound_payload_count,
      b.binding_count,b.missing_payload_bindings,
      ledger.task_id AS ledger_id,ledger.data->>'kind' AS budget_kind,ledger.data->>'version' AS budget_version
    FROM owner_page o
    LEFT JOIN wiki_pipeline_stage_checkpoints ledger ON ledger.task_id=$3||':'||o.task_id AND ledger.namespace=$3
    CROSS JOIN LATERAL (
      SELECT count(*) AS payload_count,COALESCE(sum(a.byte_size),0) AS payload_bytes,
        COALESCE(sum(pg_column_size(a.payload)),0) AS payload_column_bytes,
        count(*) FILTER (WHERE NOT EXISTS (SELECT 1 FROM wiki_task_artifact_bindings r WHERE r.task_id=a.task_id AND r.digest=a.digest)) AS unbound_payload_count
      FROM wiki_task_artifacts a WHERE a.task_id=o.task_id
    ) p CROSS JOIN LATERAL (
      SELECT count(*) AS binding_count,count(*) FILTER (WHERE a.digest IS NULL) AS missing_payload_bindings
      FROM wiki_task_artifact_bindings r LEFT JOIN wiki_task_artifacts a ON a.task_id=r.task_id AND a.digest=r.digest
      WHERE r.task_id=o.task_id
    ) b ORDER BY o.task_id`, [afterTaskId, limit + 1, RADAR_MODEL_BUDGET_NAMESPACE]);
    const rows = result.rows.slice(0, limit), records = rows.map(observeRow);
    return Result.ok({ scope: "task-artifact-owner-page", snapshotScope: "single-statement", byteUnit: "bytes",
      observedAt: result.rows[0]?.observed_at || null, afterTaskId, records,
      invalidRecords: records.filter(record => !record.ok).length, hasMore: result.rows.length > limit,
      nextTaskId: result.rows.length > limit ? rows.at(-1).task_id : null });
  }
  return { readTaskArtifactObservations };
}
function observeRow(row) {
  const fields = { maxArtifactBytes: "max_artifact_bytes", maxTaskBytes: "max_task_bytes", maxArtifacts: "max_artifacts",
    chargedBytes: "used_bytes", chargedArtifacts: "used_count", chargedBindings: "used_bindings",
    retainedPayloadCount: "payload_count", retainedPayloadBytes: "payload_bytes", payloadColumnBytes: "payload_column_bytes",
    retainedBindingCount: "binding_count", missingPayloadBindings: "missing_payload_bindings", unboundPayloadCount: "unbound_payload_count" };
  const metrics = {};
  for (const [name, key] of Object.entries(fields)) {
    if (row[key] == null || !Number.isSafeInteger(Number(row[key])) || Number(row[key]) < 0) {
      return Result.fail(`Invalid artifact metric: ${name}`, { taskId: row.task_id, code: "TASK_ARTIFACT_METRIC_INVALID" });
    }
    metrics[name] = Number(row[key]);
  }
  if (metrics.maxArtifactBytes < 1 || metrics.maxArtifactBytes > metrics.maxTaskBytes || metrics.maxArtifacts < 1
    || metrics.chargedBytes > metrics.maxTaskBytes || metrics.chargedArtifacts > metrics.maxArtifacts || metrics.chargedBindings > metrics.maxArtifacts
    || metrics.retainedPayloadBytes > metrics.chargedBytes || metrics.retainedPayloadCount > metrics.chargedArtifacts || metrics.retainedBindingCount > metrics.chargedBindings) {
    return Result.fail("Artifact counters exceed original capacity", { taskId: row.task_id, code: "TASK_ARTIFACT_METRIC_INVALID" });
  }
  return Result.ok({ taskId: row.task_id, createdAt: row.created_at, retiredAt: row.retired_at || null,
    budgetRecord: { present: Boolean(row.ledger_id), kind: row.budget_kind || null, version: row.budget_version || null },
    ...metrics, remainingBytes: metrics.maxTaskBytes - metrics.chargedBytes,
    remainingArtifacts: metrics.maxArtifacts - metrics.chargedArtifacts, remainingBindings: metrics.maxArtifacts - metrics.chargedBindings });
}
module.exports = { createPostgresTaskArtifactObservationStore };
