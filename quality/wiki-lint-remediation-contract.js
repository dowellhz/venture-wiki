"use strict";

function createEmptyRemediationSummary() {
  return {
    planned: 0,
    researchSucceeded: 0,
    patchGenerated: 0,
    qualityPassed: 0,
    autoApplied: 0,
    queuedReview: 0,
    rejected: 0,
    failed: 0
  };
}

function createRemediationExecution({
  id = "",
  findingId = "",
  targetId = "",
  targetField = "",
  category = "",
  stage = "planned",
  status = "succeeded",
  strategy = "",
  originalValue = "",
  generatedCandidate = null,
  researchBundle = null,
  patch = null,
  applyResult = null,
  effects = [],
  quality = null,
  error = "",
  startedAt = "",
  finishedAt = ""
} = {}) {
  return {
    id,
    mode: "auto_remediation",
    findingId,
    targetId,
    targetField,
    category,
    stage,
    status,
    strategy,
    originalValue,
    generatedCandidate,
    researchBundle,
    patch,
    applyResult,
    effects: normalizeEffects(effects),
    quality,
    error,
    startedAt,
    finishedAt
  };
}

function summarizeRemediationExecutions(executions = []) {
  const summary = createEmptyRemediationSummary();
  for (const execution of executions || []) {
    const stage = String(execution?.stage || "").trim();
    const status = String(execution?.status || "").trim();
    if (stage === "planned") summary.planned += 1;
    if (stage === "researched" && status === "succeeded") summary.researchSucceeded += 1;
    if (stage === "generated" && status === "succeeded") summary.patchGenerated += 1;
    if (stage === "gated" && execution?.quality?.decision === "auto_apply") summary.qualityPassed += 1;
    if (stage === "applied" && status === "succeeded") summary.autoApplied += 1;
    if (stage === "queued") summary.queuedReview += 1;
    if (stage === "rejected" || execution?.quality?.decision === "reject") summary.rejected += 1;
    if (status === "failed") summary.failed += 1;
  }
  return summary;
}

function normalizeApplyResult(result = null) {
  if (!result || typeof result !== "object") return null;
  return {
    ok: result.ok !== false,
    changed: Boolean(result.changed),
    bytesWritten: Number.isFinite(Number(result.bytesWritten)) ? Number(result.bytesWritten) : 0,
    error: result.error || "",
    effects: normalizeEffects(result.effects)
  };
}

function normalizeEffects(effects = []) {
  return Array.isArray(effects)
    ? effects.filter(Boolean).map(normalizeEffect)
    : [];
}

function normalizeEffect(effect = {}) {
  return {
    path: effect.path || "",
    storagePath: effect.storagePath || effect.path || "",
    op: effect.op || "",
    before: compactText(effect.before),
    after: compactText(effect.after),
    patchValue: compactText(effect.patchValue),
    changed: Boolean(effect.changed),
    ...(Array.isArray(effect.sourceRefs) && effect.sourceRefs.length ? { sourceRefs: effect.sourceRefs.slice(0, 10) } : {}),
    ...(Array.isArray(effect.mirrors) && effect.mirrors.length ? { mirrors: effect.mirrors.slice(0, 10) } : {})
  };
}

function buildApplyResult(operation = {}, meta = {}, before = "", after = "", patchValue = "", changed = false) {
  return {
    ok: true,
    changed,
    effects: [buildPatchEffect({ operation, meta, before, after, patchValue, changed })]
  };
}

function buildPatchEffect({ operation = {}, meta = {}, before = "", after = "", patchValue = "", changed = false } = {}) {
  return normalizeEffect({
    path: String(meta.path || operation.path || "").trim(),
    storagePath: String(meta.storagePath || meta.path || operation.path || "").trim(),
    op: String(operation.op || "").trim(),
    before,
    after,
    patchValue,
    changed,
    sourceRefs: Array.isArray(operation.sourceRefs) ? operation.sourceRefs : [],
    mirrors: Array.isArray(meta.mirrors) ? meta.mirrors : []
  });
}

function summarizeAppliedExecutions(executions = []) {
  return executions
    .filter((execution) => execution?.stage === "applied" && execution.status === "succeeded")
    .flatMap((execution) => (execution.effects || []).map((effect) => ({
      executionId: execution.id || "",
      findingId: execution.findingId || "",
      targetId: execution.targetId || "",
      targetField: execution.targetField || "",
      path: effect.path || "",
      storagePath: effect.storagePath || effect.path || "",
      before: compactText(effect.before),
      after: compactText(effect.after),
      changed: Boolean(effect.changed)
    })))
    .slice(0, 20);
}

function compactText(value = "", maxLength = 500) {
  const text = String(value || "").trim();
  return text.length > maxLength ? `${text.slice(0, maxLength)}...` : text;
}

module.exports = {
  createEmptyRemediationSummary,
  createRemediationExecution,
  summarizeRemediationExecutions,
  normalizeApplyResult,
  normalizeEffects,
  normalizeEffect,
  buildApplyResult,
  buildPatchEffect,
  summarizeAppliedExecutions,
  compactText
};
