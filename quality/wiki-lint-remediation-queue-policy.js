"use strict";
const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { planLintRemediations } = require("./wiki-lint-remediation-planner.js");
const { remediationJobId, validateRemediationChain, REMEDIATION_RETRY_LIMIT, REMEDIATION_DURATION_MS,
  REMEDIATION_RETRY_DELAY_MS } = require("./wiki-lint-remediation-chain.js");

const { REMEDIATION_JOB_TYPE } = require("../core/contracts/ingest-worker-job-types.js");
const REMEDIATION_RESULT_NAMESPACE = "wiki-lint-remediation-result-v1";

function decideRemediationQueueAction({ entryId, finding, targetField, businessTaskId, inputRevision, previousJob = null, chain = null, at }) {
  const atMs = Date.parse(at);
  if (!entryId || !finding?.id || finding.targetType !== "entry" || finding.targetId !== entryId
    || !businessTaskId || !/^[a-f0-9]{64}$/.test(inputRevision || "") || !targetField || !Number.isFinite(atMs)) return invalid();
  if (!["open", "awaiting_review"].includes(finding.status)) return Result.ok({ allowed: false, reason: "finding_closed" });
  const plan = planLintRemediations([{ ...finding, status: "open" }], { limit: 50, ignoreRetryPolicy: true })
    .find(item => item.targetField === targetField && ["existing_sources", "web_research"].includes(item.strategy));
  if (!plan) return Result.ok({ allowed: false, reason: "no_automatic_plan" });
  let attempt = 1;
  let retryLimit = REMEDIATION_RETRY_LIMIT;
  let retryDeadline = new Date(atMs + REMEDIATION_DURATION_MS).toISOString();
  const checkpoint = {};
  let lineageTargetField;
  if (previousJob || chain) {
    const p = previousJob?.payload;
    const migratingCeoTarget = finding.category === "thin_ceo_profile" && targetField === "sections.CEO"
      && p?.targetField === "sections.创始团队" && !p.lineageTargetField;
    if (!validateRemediationChain({ jobId: previousJob?.id, payload: p, chain }).ok
      || previousJob?.type !== REMEDIATION_JOB_TYPE || p?.entryId !== entryId || p.findingId !== finding.id
      || (!migratingCeoTarget && p.targetField !== targetField) || p.businessTaskId !== businessTaskId) return invalid();
    if (["queued", "running"].includes(previousJob.status)) return Result.ok({ allowed: false, duplicate: true, reason: "already_queued", job: previousJob });
    if (previousJob.status === "cancelled") return Result.ok({ allowed: false, reason: "cancelled", job: previousJob });
    if (previousJob.status === "completed") {
      if (!previousJob.result?.record?.inputRevision) return invalid();
      if (!migratingCeoTarget && previousJob.result.record.inputRevision === inputRevision) return Result.ok({ allowed: false, reason: "completed", job: previousJob });
    } else if (previousJob.status !== "failed") return invalid();
    const blocked = remediationRetryBlockReason(previousJob, chain, atMs);
    if (blocked) return Result.ok({ allowed: false, reason: blocked, job: previousJob });
    lineageTargetField = p.lineageTargetField || (migratingCeoTarget ? p.targetField : undefined);
    attempt = p.attempt + 1;
    retryLimit = chain.retryLimit;
    retryDeadline = chain.retryDeadline;
    for (const namespace of ["wikiLintResearch", "wikiLintPatch"]) {
      if (previousJob.checkpoint?.[namespace]) checkpoint[namespace] = structuredClone(previousJob.checkpoint[namespace]);
    }
  }
  const id = remediationJobId({ entryId, findingId: finding.id, targetField, lineageTargetField, businessTaskId, attempt });
  return Result.ok({ allowed: true, job: { id, type: REMEDIATION_JOB_TYPE, status: "queued", checkpoint,
    payload: { entryId, findingId: finding.id, targetField, ...(lineageTargetField ? { lineageTargetField } : {}), businessTaskId, inputRevision, attempt, retryLimit, retryDeadline,
      retryOfJobId: previousJob?.id || "", notBefore: previousJob ? new Date(atMs + REMEDIATION_RETRY_DELAY_MS).toISOString() : "" }, updatedAt: at } });
}

function remediationRetryBlockReason(previousJob, chain, atMs) {
  if (previousJob.payload.attempt >= chain.retryLimit || atMs + REMEDIATION_RETRY_DELAY_MS >= Date.parse(chain.retryDeadline)) return "retry_exhausted";
  if (/BUDGET_(?:EXHAUSTED|RETIRED)|MIGRATION_REQUIRED|IDENTITY_REQUIRED/.test(previousJob.result?.code || "")) return "budget_or_identity_blocked";
  if (previousJob.result?.code === "REMEDIATION_PATCH_REJECTED" && previousJob.result?.error === "empty-patch") return "non_retryable_result";
  return "";
}

function invalid() { return Result.fail("修复任务身份或累计重试历史不完整", { code: "REMEDIATION_HISTORY_REQUIRED" }); }
function remediationInputRevision({ entry, finding, sources, targetField }) {
  const ordered = [...sources].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return createHash("sha256").update(stableSerialize({ entry, finding, sources: ordered, targetField })).digest("hex");
}
module.exports = { remediationRetryBlockReason, decideRemediationQueueAction, remediationInputRevision, REMEDIATION_JOB_TYPE, REMEDIATION_RESULT_NAMESPACE };
