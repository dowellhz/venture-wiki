"use strict";
const { Result } = require("../shared/result.js");
const { createHash } = require("node:crypto");

function decideClassificationRetry(job, at, { maxAttempts = 3, retryDelayMs = 300000, failure = "" } = {}) {
  const attempt = job.payload?.attempt ?? 1;
  const limit = job.payload?.retryLimit ?? Math.min(maxAttempts, 3);
  if (!Number.isSafeInteger(attempt) || attempt < 1 || !Number.isSafeInteger(limit) || limit < 1
    || !Number.isFinite(Date.parse(at)) || !Number.isSafeInteger(retryDelayMs) || retryDelayMs < 0) {
    return Result.fail("分类重试历史或策略无效", { code: "CLASSIFICATION_RETRY_HISTORY_INVALID" });
  }
  if (attempt >= limit) return Result.ok({ allowed: false, attempt, limit, reason: "retry_exhausted" });
  const startedAt = Date.parse(job.startedAt || job.updatedAt || at);
  if (!Number.isFinite(startedAt)) return Result.fail("分类重试起始时间无效", { code: "CLASSIFICATION_RETRY_HISTORY_INVALID" });
  const retryDeadline = job.payload?.retryDeadline || new Date(startedAt + 86400000).toISOString();
  if (!Number.isFinite(Date.parse(retryDeadline))) return Result.fail("分类重试时限无效", { code: "CLASSIFICATION_RETRY_HISTORY_INVALID" });
  if (Date.parse(at) + retryDelayMs >= Date.parse(retryDeadline)) return Result.ok({ allowed: false, reason: "retry_deadline_exhausted" });
  const nextAttempt = attempt + 1;
  const id = `job_company_directory_classification_retry_${createHash("sha256").update([job.id, nextAttempt].join("|")).digest("hex").slice(0, 24)}`;
  const artifact = job.checkpoint?.companyDirectoryClassification;
  return Result.ok({ allowed: true, job: { id, type: "company-directory-classification", status: "queued",
    payload: { ...job.payload, attempt: nextAttempt, retryLimit: limit, retryDeadline, retryOfJobId: job.id,
      notBefore: new Date(Date.parse(at) + retryDelayMs).toISOString(), lastFailure: String(failure || "") },
    checkpoint: artifact ? { companyDirectoryClassification: structuredClone(artifact) } : {},
    updatedAt: at, version: 0 } });
}
function classificationExecutionWindow(job, at) {
  const deadline = job.payload?.retryDeadline;
  if (!deadline) return Result.ok({ allowed: true, remainingMs: null });
  const remainingMs = Date.parse(deadline) - Date.parse(at);
  if (!Number.isFinite(remainingMs)) return Result.fail("分类执行时限无效", { code: "CLASSIFICATION_RETRY_HISTORY_INVALID" });
  return Result.ok({ allowed: remainingMs > 0, remainingMs: Math.max(0, remainingMs), reason: remainingMs > 0 ? "" : "retry_deadline_exhausted" });
}
module.exports = { decideClassificationRetry, classificationExecutionWindow };
