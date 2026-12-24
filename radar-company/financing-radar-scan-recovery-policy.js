"use strict";
const { Result } = require("../shared/result.js");

function decideScanExecution(job, at) {
  const previous = job.checkpoint?.scanExecution;
  const retry = job.checkpoint?.scanRetry;
  const hasRetry = Object.hasOwn(job.checkpoint || {}, "scanRetry");
  const attempts = previous ? previous.attempts : job.status === "running" || job.version > 0 ? 1 : 0;
  const startedAt = previous ? previous.startedAt : job.startedAt || job.createdAt || job.updatedAt || at;
  const elapsed = Date.parse(at) - Date.parse(startedAt);
  const validRetry = !hasRetry || Boolean(retry && retry.version === 1
    && typeof retry.nextAttemptAt === "string" && Number.isFinite(Date.parse(retry.nextAttemptAt))
    && Array.isArray(retry.history) && retry.history.length <= 2);
  const valid = (!previous || previous.version === 1) && validRetry
    && Number.isSafeInteger(attempts) && attempts >= 0 && Number.isFinite(elapsed) && elapsed >= 0;
  const allowed = valid && !previous?.exhausted && attempts < 3 && elapsed < 7 * 86400000;
  return Result.ok({ allowed,
    execution: { version: 1, attempts: allowed ? attempts + 1 : attempts, startedAt,
      maxAttempts: 3, maxDurationMs: 7 * 86400000, exhausted: !allowed, updatedAt: at },
    error: allowed ? "" : "扫描执行次数或时限已耗尽，或历史计次无效；已保存产物与预算保留" });
}
module.exports = { decideScanExecution };
