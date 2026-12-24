"use strict";
const { Result } = require("../shared/result.js");

const { applyLintPatchToState } = require("./wiki-lint-patch-applier.js");
const { createRemediationExecution } = require("./wiki-lint-remediation-result.js");

async function applyStoredRemediationPatch({
  payload = {},
  read = async () => ({}),
  write = async () => {},
  readTarget = null,
  writeTarget = null,
  auditRecord = async () => {},
  id = defaultId,
  now = () => new Date().toISOString()
} = {}) {
  const findingId = String(payload.findingId || "").trim();
  if (!findingId) return { ok: false, error: "findingId is required" };
  const state = structuredClone(await read(payload));
  const finding = (state.lintFindings || []).find((item) => item.id === findingId);
  if (!finding) return { ok: false, error: "Finding not found", state };
  if (finding.status === "resolved") return Result.ok({ skipped: true, reason: "already-resolved", state });
  const expectedFinding = structuredClone(finding);
  const patch = finding.detail?.remediation?.patch;
  if (!patch?.operations?.length) return { ok: false, error: "No remediation patch found", state };
  if (patch.targetId !== finding.targetId) return Result.fail("修复补丁与发现目标不一致", { code: "LINT_REPAIR_TARGET_CONFLICT" });
  const targeted = typeof readTarget === "function" || typeof writeTarget === "function";
  if (targeted && (typeof readTarget !== "function" || typeof writeTarget !== "function")) return Result.fail("条件修复存储不完整", { code: "LINT_REPAIR_VERSION_REQUIRED" });
  const targetState = targeted ? structuredClone(await readTarget({ finding, payload })) : state;
  const entry = targetState.entries?.find(item => item.id === finding.targetId);
  const expectedRevision = entry?.entryRevision;
  if (targeted && (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0 || finding.targetType !== "entry")) {
    return Result.fail("修复写入需要权威条目版本", { code: "LINT_REPAIR_VERSION_REQUIRED" });
  }
  const execution = createRemediationExecution({
    id: id("lint_remediation"),
    findingId,
    targetId: finding.targetId,
    category: finding.category,
    stage: "applied",
    strategy: finding.detail?.remediation?.strategy || "review_apply",
    patch,
    quality: finding.detail?.remediation?.quality || null,
    startedAt: now()
  });
  const applied = applyLintPatchToState(targetState, patch, { now, requireInputBinding: true });
  execution.status = applied.ok === false ? "failed" : "succeeded";
  execution.error = applied.error || "";
  execution.finishedAt = now();
  if (applied.ok === false) {
    finding.detail = { ...(finding.detail || {}), lastError: applied.error, lastErrorType: "remediation", lastFailedAt: execution.finishedAt };
  } else {
    const independentAudit = Boolean(finding.detail?.auditProjection);
    finding.status = applied.changed ? (independentAudit ? "open" : "resolved") : finding.status;
    finding.resolvedAt = applied.changed && !independentAudit ? execution.finishedAt : "";
    if (independentAudit && applied.changed) finding.detail = { ...finding.detail,
      auditProjection: { ...finding.detail.auditProjection, reviewVersion: (finding.detail.auditProjection.reviewVersion || 0) + 1 },
      remediationApplied: { executionId: execution.id, requiresReaudit: true, at: execution.finishedAt } };
    finding.updatedAt = execution.finishedAt;
  }
  state.lintExecutions = [execution, ...(state.lintExecutions || [])].slice(0, 500);
  finding.updatedAt = execution.finishedAt;
  if (targeted) {
    const saved = await writeTarget({ finding, state: targetState, expectedRevision, expectedFinding,
      expectedSourceVersions: patch.inputBinding?.sourceVersions, entryChanged: applied.ok === true && applied.changed === true, remediationOutcome: { finding, execution }, payload });
    if (saved?.ok !== true) return saved?.ok === false ? saved : Result.fail("修复保存未确认", { code: "LINT_REPAIR_WRITE_UNCERTAIN" });
    if (Number.isSafeInteger(saved.entryRevision)) entry.entryRevision = saved.entryRevision;
    state.entries = targetState.entries;
    state.sources = targetState.sources || [];
  } else await write(state, {
    entityChanged: applied.ok === true && applied.changed === true,
    targetType: finding.targetType || "entry",
    targetId: finding.targetId,
    operation: "remediation.apply"
  });
  await auditRecord(applied.ok === false ? "wiki.lint.remediation.apply.failure" : "wiki.lint.remediation.apply", {
    actor: payload.actor || "wiki.lint",
    findingId,
    status: execution.status,
    reason: execution.error
  });
  return applied.ok === false ? { ...applied, state, execution } : { ok: true, state, execution };
}

function defaultId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

module.exports = {
  applyStoredRemediationPatch
};
