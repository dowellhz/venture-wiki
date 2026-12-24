"use strict";
const { Result } = require("../shared/result.js");
const MAX_ATTEMPTS = 60;
const MAX_URL_ATTEMPTS = 3;
function inspectManualEvidenceFetchBudget(previous, historyRequired = false) {
  if (!previous && historyRequired) return Result.fail("历史来源抓取用量尚未核验", { code: "RADAR_EVIDENCE_FETCH_HISTORY_REQUIRED" });
  const budget = previous || { version: 1, attempts: [] };
  if (budget.version !== 1 || !Array.isArray(budget.attempts) || budget.attempts.length > MAX_ATTEMPTS
    || budget.attempts.some(item => typeof item !== "string" || !/^https?:\/\//.test(item))) {
    return Result.fail("来源抓取预算记录无效", { code: "RADAR_EVIDENCE_FETCH_BUDGET_INVALID" });
  }
  return Result.ok({ budget });
}
function reserveManualEvidenceFetch(previous, url, historyRequired = false) {
  const inspected = inspectManualEvidenceFetchBudget(previous, historyRequired);
  if (!inspected.ok) return inspected;
  const { budget } = inspected;
  if (budget.attempts.length >= MAX_ATTEMPTS || budget.attempts.filter(item => item === url).length >= MAX_URL_ATTEMPTS) {
    return Result.fail("来源抓取次数已达上限，已保留现有来源", { code: "RADAR_EVIDENCE_FETCH_BUDGET_EXHAUSTED" });
  }
  return Result.ok({ budget: { version: 1, attempts: [...budget.attempts, url] } });
}
module.exports = { reserveManualEvidenceFetch, inspectManualEvidenceFetchBudget };
