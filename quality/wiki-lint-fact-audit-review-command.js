"use strict";
const { Result } = require("../shared/result.js");

async function reviewFactAuditFinding(payload = {}, { commit, actor, now = () => new Date().toISOString() } = {}) {
  const { findingId, expected, action } = payload;
  const reason = typeof payload.reason === "string" ? payload.reason.trim() : "";
  const statuses = { acknowledge: "wontfix", require_review: "awaiting_review", reopen: "open" };
  if (typeof findingId !== "string" || !findingId.startsWith("lint_fact_audit_")
    || !Object.hasOwn(statuses, action) || !reason || reason.length > 2000 || !actor
    || typeof expected?.jobId !== "string" || !expected.jobId
    || typeof expected?.inputRevision !== "string" || !expected.inputRevision
    || !Number.isSafeInteger(expected?.reviewVersion) || expected.reviewVersion < 0) {
    return Result.fail("审计处理需要有效动作、原因、操作者及所见结果版本", { code: "FACT_AUDIT_REVIEW_INVALID" });
  }
  if (typeof commit !== "function") return Result.fail("审计处理存储不可用", { code: "FACT_AUDIT_REVIEW_UNAVAILABLE" });
  return commit({ findingId, expected, transition: finding => {
    if (finding.category !== "cross_page_contradiction" || finding.targetType !== "entry"
      || finding.status === "resolved" || !["open", "wontfix", "awaiting_review"].includes(finding.status)) {
      return Result.fail("当前审计结果不能执行该处理动作", { code: "FACT_AUDIT_REVIEW_CONFLICT" });
    }
    const at = now();
    return Result.ok({ finding: { ...finding, status: statuses[action], updatedAt: at, resolvedAt: "",
      detail: { ...finding.detail, auditProjection: { ...finding.detail.auditProjection, reviewVersion: expected.reviewVersion + 1 },
        auditReview: { action, reason, actor, at, jobId: expected.jobId, inputRevision: expected.inputRevision } } } });
  } });
}
module.exports = { reviewFactAuditFinding };
