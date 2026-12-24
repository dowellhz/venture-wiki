"use strict";
const { Result } = require("../shared/result.js");
const { inspectManualEvidenceFetchBudget } = require("./manual-evidence-fetch-budget.js");
function validateManualEvidenceProgress(progress) {
  const budget = inspectManualEvidenceFetchBudget(progress?.fetchBudget, true);
  if (!budget.ok) return budget;
  const url = value => typeof value === "string" && value.length <= 4096 && /^https?:\/\//.test(value);
  if (progress?.version !== 1 || !/^[a-f0-9]{64}$/.test(progress.inputRevision || "")
    || !/^[a-f0-9]{64}$/.test(progress.requestKey || "")
    || !Array.isArray(progress.urls) || progress.urls.length > 20 || !progress.urls.every(url)
    || new Set(progress.urls).size !== progress.urls.length
    || !Array.isArray(progress.completed) || progress.completed.length > progress.urls.length
    || progress.completed.some(item => !progress.urls.includes(item?.url) || !url(item.sourceUrl))
    || new Set(progress.completed.map(item => item.url)).size !== progress.completed.length
    || !Array.isArray(progress.failures) || progress.failures.length > progress.urls.length
    || progress.failures.some(item => !progress.urls.includes(item?.url) || typeof item.error !== "string" || item.error.length > 500)
    || !budget.budget.attempts.every(url)) {
    return Result.fail("来源恢复阶段进度无效", { code: "RADAR_SOURCE_PROGRESS_INVALID" });
  }
  return Result.ok({ progress: { version: 1, inputRevision: progress.inputRevision, requestKey: progress.requestKey,
    urls: [...progress.urls], completed: progress.completed.map(({ url, sourceUrl }) => ({ url, sourceUrl })),
    failures: progress.failures.map(({ url, error }) => ({ url, error })), fetchBudget: structuredClone(progress.fetchBudget) } });
}
module.exports = { validateManualEvidenceProgress };
