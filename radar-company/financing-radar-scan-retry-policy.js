"use strict";
const { Result } = require("../shared/result.js");
const { decideScanExecution } = require("./financing-radar-scan-recovery-policy.js");

const TRANSIENT_CODES = new Set(["RADAR_SCAN_SOURCE_FAILED", "ETIMEDOUT", "ECONNRESET", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_CONNECT_TIMEOUT"]);
function decideScanRetry(job, at, failure) {
  const execution = job.checkpoint?.scanExecution;
  const budget = decideScanExecution(job, at);
  if (execution?.version !== 1 || !budget.allowed) return Result.ok({ allowed: false,
    reason: budget.error || "缺少有效扫描执行记录，不能自动重试" });
  const failures = failure.result?.failures || [];
  const transient = ["RADAR_SCAN_BUSY", "RADAR_MODEL_BUDGET_TEMPORARILY_UNAVAILABLE"].includes(failure.code) || failures.length > 0
    && failures.every(item => ["search", "extraction", "rss"].includes(item.stage)
      && !(item.stage === "search" && item.channel && item.resumable !== true)
      && (TRANSIENT_CODES.has(item.code) || isRecoverableProviderFailure(item)));
  const nextAttemptAt = new Date(Date.parse(at) + 5 * 60000).toISOString();
  const allowed = execution?.version === 1 && budget.allowed && transient
    && Date.parse(nextAttemptAt) - Date.parse(execution.startedAt) < 7 * 86400000;
  if (!allowed) return Result.ok({ allowed: false,
    reason: transient ? "扫描累计时限不足以安排下一次执行" : "该失败未满足自动续跑条件" });
  const history = job.checkpoint?.scanRetry?.history || [];
  if (!Array.isArray(history) || history.length >= 2) return Result.ok({ allowed: false, reason: "扫描恢复记录无效或等待次数已耗尽" });
  return Result.ok({ allowed: true, retry: { version: 1, failedAttempt: execution.attempts, nextAttemptAt,
    history: [...history, { attempt: execution.attempts, at, code: failure.code, error: failure.error, failures }] } });
}
function isRecoverableProviderFailure(item) {
  if (item.stage !== "search" || item.resumable !== true
    || !["SEARCH_PROVIDER_FAILED", "SEARCH_PROVIDER_PAGE_FAILED", "SEARCH_PAGE_ACQUISITION_FAILED"].includes(item.code)) return false;
  const status = Number(item.statusCode);
  return status === 429 || status >= 500 && status <= 599 || TRANSIENT_CODES.has(item.causeCode);
}
module.exports = { decideScanRetry };
