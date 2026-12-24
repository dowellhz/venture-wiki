"use strict";

const MANUAL_EVIDENCE_SOURCE_RETRY_NAMESPACE = "radar-source-retry-v1";
const MANUAL_EVIDENCE_RETENTION_NAMESPACE = "radar-evidence-source-v1";
const RADAR_MODEL_BUDGET_NAMESPACE = "radar-model-budget-v1";
const INDEX_MODEL_BUDGET_BINDING_NAMESPACE = "index-model-budget-binding-v1";
const INDEX_MODEL_BUDGET_NAMESPACE = "index-model-budget-v1";
const RADAR_JOB_RECOVERY_NAMESPACE = "radar-job-recovery-v1";
const DEDICATED_CHECKPOINT_NAMESPACES = Object.freeze([MANUAL_EVIDENCE_SOURCE_RETRY_NAMESPACE, MANUAL_EVIDENCE_RETENTION_NAMESPACE, RADAR_MODEL_BUDGET_NAMESPACE, RADAR_JOB_RECOVERY_NAMESPACE, INDEX_MODEL_BUDGET_NAMESPACE, INDEX_MODEL_BUDGET_BINDING_NAMESPACE]);

/** @param {unknown} taskId */
function assertGenericCheckpointAccess(taskId, namespace = "") {
  if (DEDICATED_CHECKPOINT_NAMESPACES.includes(String(namespace || "").trim())
    || DEDICATED_CHECKPOINT_NAMESPACES.some(prefix => String(taskId || "").trim().startsWith(`${prefix}:`))) {
    throw Object.assign(new Error("Checkpoint requires its dedicated owner repository"), {
      code: "PIPELINE_CHECKPOINT_DEDICATED_OWNER", retryable: false
    });
  }
}

/**
 * @typedef {{ok: boolean, conflict?: boolean, error?: string, revision?: number}} CheckpointWriteResult
 */

/**
 * Legacy job checkpoint callbacks return void; explicit failures must always reject progression.
 * @param {CheckpointWriteResult | boolean | void} result
 */
function assertCheckpointPersisted(result) {
  if (result === false || (typeof result === "object" && result && (result.ok === false || result.conflict))) {
    const conflict = typeof result === "object" && result.conflict;
    const error = Object.assign(new Error(typeof result === "object" && result.error || "Pipeline checkpoint persistence failed"), {
      code: conflict ? "conflict" : "checkpoint_persistence_failed",
      category: conflict ? "concurrency" : "storage", retryable: true
    });
    throw error;
  }
}

module.exports = { MANUAL_EVIDENCE_SOURCE_RETRY_NAMESPACE, MANUAL_EVIDENCE_RETENTION_NAMESPACE, assertCheckpointPersisted, assertGenericCheckpointAccess,
  RADAR_MODEL_BUDGET_NAMESPACE, RADAR_JOB_RECOVERY_NAMESPACE, INDEX_MODEL_BUDGET_NAMESPACE, INDEX_MODEL_BUDGET_BINDING_NAMESPACE, DEDICATED_CHECKPOINT_NAMESPACES };
