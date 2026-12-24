"use strict";
const { isCandidateAutoIngestSuppressed } = require("./auto-ingest-suppression.js");
const { Result } = require("../shared/result.js");
const { resolveFinancingIngestTaskIdentity } = require("./financing-ingest-task-identity.js");
const { radarCandidateWorkflowPatch, RADAR_WORKFLOW_EVENTS } = require("../shared/radar-candidate-workflow-state-machine.js");
const GRANT_DURATION_MS = 24 * 60 * 60 * 1000;

function inspectHistoricalAttemptGrant(candidate, nowMs = Date.now()) {
  const grant = candidate.autoIngestHistoricalGrant;
  if (grant === undefined) return Result.ok({ grant: null });
  const identity = resolveFinancingIngestTaskIdentity(candidate);
  if (!grant || grant.version !== 1 || grant.id !== "historical-queue-recovery-v1"
    || !identity.ok || grant.taskId !== identity.taskId
    || !Number.isSafeInteger(grant.baselineAttempts) || grant.baselineAttempts < 0
    || !Number.isSafeInteger(grant.maxAttempts) || grant.maxAttempts !== grant.baselineAttempts + 1
    || !Number.isSafeInteger(grant.issuedAt) || grant.issuedAt < 0
    || grant.expiresAt !== grant.issuedAt + GRANT_DURATION_MS
    || typeof grant.evidence !== "string" || !grant.evidence.trim()
    || !/^[a-f0-9]{64}$/.test(grant.snapshotHash || "")
    || !Number.isSafeInteger(Number(candidate.autoIngestAttempts))
    || Number(candidate.autoIngestAttempts) < grant.baselineAttempts) {
    return Result.fail("历史恢复额度记录不兼容，不能重新授予", { code: "RADAR_HISTORICAL_GRANT_INVALID" });
  }
  return Result.ok({ grant, expired: nowMs < grant.issuedAt || nowMs >= grant.expiresAt });
}

function buildHistoricalAttemptGrant(candidate, { snapshotHash, evidence, actor, nowMs = Date.now() }) {
  if (candidate.autoIngestHistoricalGrant !== undefined) return Result.fail("此候选已记录历史恢复额度", { code: "RADAR_HISTORICAL_GRANT_EXISTS" });
  if (candidate.autoIngestStatus !== "failed" || candidate.workflow?.blockingCode !== "queue-stalled"
    || candidate.entryId || candidate.autoIngestEntryId || candidate.autoIngestJobId
    || ["published", "archived"].includes(candidate.workflow?.outcome)
    || isCandidateAutoIngestSuppressed(candidate)) {
    return Result.fail("仅允许无任务绑定、未发布且已核对的历史排队失败候选", { code: "RADAR_HISTORICAL_GRANT_INELIGIBLE" });
  }
  const attempts = Number(candidate.autoIngestAttempts);
  const identity = resolveFinancingIngestTaskIdentity(candidate);
  if (!identity.ok) return identity;
  if (!Number.isSafeInteger(attempts) || attempts < 0 || !Number.isSafeInteger(attempts + 1)
    || !Number.isSafeInteger(nowMs) || nowMs < 0 || nowMs + GRANT_DURATION_MS > 8640000000000000
    || !/^[a-f0-9]{64}$/.test(snapshotHash || "") || typeof evidence !== "string"
    || !evidence.trim() || evidence.length > 2000 || typeof actor !== "string" || !actor.trim()) {
    return Result.fail("缺少有效历史计数、快照或核对依据", { code: "RADAR_HISTORICAL_GRANT_INVALID" });
  }
  const updatedAt = new Date(nowMs).toISOString();
  return Result.ok({ patch: {
    autoIngestTaskId: identity.taskId,
    autoIngestHistoricalGrant: { version: 1, id: "historical-queue-recovery-v1", taskId: identity.taskId,
      baselineAttempts: attempts, maxAttempts: attempts + 1, issuedAt: nowMs, expiresAt: nowMs + GRANT_DURATION_MS,
      snapshotHash, evidence: evidence.trim(), actor, previousFailure: {
        code: candidate.workflow.blockingCode, error: candidate.autoIngestError || "", at: candidate.autoIngestAt || "" } },
    autoIngestStatus: "", autoIngestDisposition: "", autoIngestFailureCategory: "",
    autoIngestError: "", autoIngestNextRetryAt: "", autoIngestAt: updatedAt,
    ...radarCandidateWorkflowPatch(candidate, RADAR_WORKFLOW_EVENTS.REOPEN, { updatedAt })
  } });
}
module.exports = { inspectHistoricalAttemptGrant, buildHistoricalAttemptGrant };
