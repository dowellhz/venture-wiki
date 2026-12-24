"use strict";
const { createHash } = require("node:crypto");
const { stableSerialize } = require("../shared/derived-artifact-model.js");
const { Result } = require("../shared/result.js");

function planClassificationHistory({ entryId, sourceSignature, jobs = [] } = {}) {
  const refuse = reason => Result.fail("分类历史不能安全自动迁移", { code: "CLASSIFICATION_HISTORY_RECONCILIATION_REQUIRED", reason });
  if (!entryId || !sourceSignature || !Array.isArray(jobs) || !jobs.length) return refuse("history_missing");
  if (jobs.length > 100) return refuse("history_truncated");
  const byId = new Map();
  for (const job of jobs) {
    if (!job?.id || byId.has(job.id) || job.type !== "company-directory-classification"
      || job.payload?.entryId !== entryId || job.payload?.sourceSignature !== sourceSignature) return refuse("identity_inconsistent");
    if (!["failed", "cancelled", "completed"].includes(job.status)) return refuse("active_or_unknown_state");
    byId.set(job.id, job);
  }
  const roots = jobs.filter(job => !job.payload.retryOfJobId);
  if (roots.length !== 1) return refuse("multiple_or_missing_roots");
  const root = roots[0];
  const limit = root.payload.retryLimit;
  const deadline = root.payload.retryDeadline;
  if (root.payload.attempt !== 1 || !Number.isSafeInteger(limit) || limit < 1
    || !deadline || !Number.isFinite(Date.parse(deadline))) return refuse("budget_history_unknown");
  const chain = [];
  let current = root;
  while (current) {
    if (chain.includes(current.id)) return refuse("cycle");
    const payload = current.payload;
    if (payload.attempt !== chain.length + 1 || payload.retryLimit !== limit
      || payload.retryDeadline !== deadline || payload.attempt > limit) return refuse("budget_history_inconsistent");
    chain.push(current.id);
    const children = jobs.filter(job => job.payload.retryOfJobId === current.id);
    if (children.length > 1) return refuse("forked_history");
    current = children[0];
  }
  if (chain.length !== jobs.length) return refuse("disconnected_history");
  const head = byId.get(chain.at(-1));
  const fingerprint = createHash("sha256").update(stableSerialize({ entryId, sourceSignature,
    jobs: [...jobs].sort((a, b) => a.id.localeCompare(b.id, "en")) })).digest("hex");
  return Result.ok({ fingerprint, rootJobId: root.id, headJobId: head.id, jobIds: chain,
    attempt: head.payload.attempt, retryLimit: limit, retryDeadline: deadline,
    checkpointAvailable: Boolean(head.checkpoint?.companyDirectoryClassification),
    historicalUsage: "not_reconstructed", newAllowance: 0 });
}
module.exports = { planClassificationHistory };
