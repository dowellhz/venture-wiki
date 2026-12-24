"use strict";
const { Result } = require("../shared/result.js");
const RECOVERY_BLOCK_CODES = new Set([
  "MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED",
  "RADAR_EVIDENCE_FETCH_BUDGET_EXHAUSTED", "RADAR_EVIDENCE_FETCH_BUDGET_INVALID", "RADAR_EVIDENCE_FETCH_HISTORY_REQUIRED",
  "RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED", "RADAR_EVIDENCE_TIME_HISTORY_REQUIRED",
  "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED", "RADAR_EVIDENCE_TIME_CLOCK_INVALID", "RADAR_EVIDENCE_TIME_BUDGET_INVALID"
]);
function isManualEvidenceRecoveryBlocked(code) { return RECOVERY_BLOCK_CODES.has(code); }
function reserveManualEvidenceRecovery(checkpoint = {}, nowMs = Date.now()) {
  const progress = checkpoint.manualEvidenceProgress;
  const request = checkpoint.manualEvidenceRequest;
  const mode = request?.mode || "supplement";
  const urls = request?.urls || progress?.urls;
  const validRequest = mode === "reevaluate"
    ? request?.sourceSnapshot?.version === 1 && Boolean(request.sourceSnapshot.ref && request.sourceSnapshot.digest)
    : mode === "supplement" && Boolean(progress?.fetchBudget) && Array.isArray(urls)
      && urls.length > 0 && urls.length <= 20 && urls.every(url => typeof url === "string" && /^https?:\/\//.test(url));
  const recovery = checkpoint.manualEvidenceRecovery || { attempts: 0, nextAttemptAt: 0 };
  if (checkpoint.manualEvidence?.stage === "evaluated" || isManualEvidenceRecoveryBlocked(checkpoint.manualEvidence?.code) || !validRequest
    || !Number.isSafeInteger(recovery.attempts) || recovery.attempts < 0 || recovery.attempts >= 3
    || !Number.isFinite(recovery.nextAttemptAt) || recovery.nextAttemptAt > nowMs || recovery.blocked) {
    return Result.fail("补证据恢复未到执行时间、已完成或已达恢复上限", { code: "RADAR_EVIDENCE_RECOVERY_NOT_DUE" });
  }
  return Result.ok({ mode, sourceSnapshot: request?.sourceSnapshot, urls: mode === "supplement" ? [...urls] : [], recovery: { attempts: recovery.attempts + 1,
    nextAttemptAt: nowMs + 60000 * (2 ** recovery.attempts) } });
}
module.exports = { reserveManualEvidenceRecovery, isManualEvidenceRecoveryBlocked };
