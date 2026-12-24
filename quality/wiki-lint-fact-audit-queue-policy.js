"use strict";
const { semanticScopeRevision } = require("./wiki-lint-semantic-review-projection.js");
const { FACT_REVIEW_DESIGN_VERSION } = require("./wiki-lint-fact-review-contract.js");
const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { WIKI_LINT_FACT_AUDIT_JOB_TYPE: TYPE } = require("./wiki-lint-fact-audit-job.js");

function decideFactAuditQueueAction({ entryId, businessTaskId, previousJob = null, inputRevision, semanticRevision = semanticScopeRevision([]), at }) {
  const atMs = Date.parse(at);
  if (!entryId || !businessTaskId || !inputRevision || !Number.isFinite(atMs)) return invalid();
  let attempt = 1;
  let retryLimit = 3;
  let retryDeadline = new Date(atMs + 86400000).toISOString();
  let checkpoint = {};
  if (previousJob) {
    const p = previousJob.payload || {};
    if (previousJob.type !== TYPE || p.entryId !== entryId || p.businessTaskId !== businessTaskId
      || !Number.isSafeInteger(p.attempt) || p.attempt < 1 || !Number.isSafeInteger(p.retryLimit)
      || p.retryLimit < p.attempt || !Number.isFinite(Date.parse(p.retryDeadline))) return invalid();
    if (["queued", "running"].includes(previousJob.status)) return Result.ok({ allowed: false, duplicate: true, reason: "already_queued", job: previousJob });
    if (previousJob.status === "cancelled") return Result.ok({ allowed: false, reason: "cancelled", job: previousJob });
    if (previousJob.status === "completed") {
      if (!previousJob.result?.record?.inputRevision) return invalid();
      if (previousJob.result.record.inputRevision === inputRevision && previousJob.result.record.reviewDesignVersion === FACT_REVIEW_DESIGN_VERSION
        && (previousJob.result.record.semanticRevision || semanticScopeRevision([])) === semanticRevision) return Result.ok({ allowed: false, reason: "completed", job: previousJob });
    } else if (previousJob.status !== "failed") return invalid();
    if (p.attempt >= p.retryLimit || atMs + 300000 >= Date.parse(p.retryDeadline)) {
      return Result.ok({ allowed: false, reason: "retry_exhausted", job: previousJob });
    }
    if (/BUDGET_(?:EXHAUSTED|RETIRED)|MIGRATION_REQUIRED|IDENTITY_REQUIRED/.test(previousJob.result?.code || "")) {
      return Result.ok({ allowed: false, reason: "budget_or_identity_blocked", job: previousJob });
    }
    attempt = p.attempt + 1;
    retryLimit = p.retryLimit;
    retryDeadline = p.retryDeadline;
    if (previousJob.checkpoint?.wikiLintFactReview) checkpoint = { wikiLintFactReview: structuredClone(previousJob.checkpoint.wikiLintFactReview) };
  }
  const id = `job_fact_audit_${createHash("sha256").update(JSON.stringify([entryId,businessTaskId,attempt])).digest("hex")}`;
  return Result.ok({ allowed: true, job: { id, type: TYPE, status: "queued", checkpoint,
    payload: { entryId, businessTaskId, inputRevision, attempt, retryLimit, retryDeadline,
      retryOfJobId: previousJob?.id || "", notBefore: previousJob ? new Date(atMs + 300000).toISOString() : "" }, updatedAt: at } });
}
function invalid() { return Result.fail("事实审计重试身份或历史不完整", { code: "FACT_AUDIT_HISTORY_REQUIRED" }); }
module.exports = { decideFactAuditQueueAction };
