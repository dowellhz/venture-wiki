"use strict";
const { Result } = require("../shared/result.js");
function prepareManualEvidenceTimeBudget(claim, durationMs, nowMs = Date.now(), attemptMs = 5 * 60 * 1000) {
  const checkpoint = claim.work.checkpoint || {}, candidateKey = claim.work.candidateKey;
  if (!candidateKey || !claim.work.leaseId || ![nowMs, durationMs, attemptMs].every(Number.isSafeInteger) || durationMs <= 0 || attemptMs <= 0) {
    return Result.fail("证据执行时间预算参数无效", { code: "RADAR_EVIDENCE_TIME_BUDGET_INVALID" });
  }
  const previous = checkpoint.manualEvidenceTimeBudget;
  if ((previous && previous.version !== 2) || (!previous && (checkpoint.manualEvidenceProgress || checkpoint.manualEvidenceRequest))) {
    return Result.fail("历史证据执行时间尚未核验", { code: "RADAR_EVIDENCE_TIME_HISTORY_REQUIRED" });
  }
  const budget = previous || { version: 2, candidateKey, limitMs: durationMs, chargedMs: 0, settledMs: 0, uncertainMs: 0, attempts: 0 };
  if (budget.candidateKey !== candidateKey || ![budget.limitMs, budget.chargedMs, budget.settledMs, budget.uncertainMs, budget.attempts].every(Number.isSafeInteger)
    || budget.limitMs <= 0 || [budget.chargedMs, budget.settledMs, budget.uncertainMs, budget.attempts].some(value => value < 0)
    || budget.chargedMs !== budget.settledMs + budget.uncertainMs + (budget.reservation?.status === "reserved" ? budget.reservation.ms : 0)
    || (budget.attempts > 0 && !budget.reservation)
    || (budget.reservation && (!Number.isSafeInteger(budget.reservation.ms) || budget.reservation.ms <= 0
      || !budget.reservation.leaseId || !["reserved", "settled"].includes(budget.reservation.status)))) {
    return Result.fail("证据执行时间预算记录无效", { code: "RADAR_EVIDENCE_TIME_BUDGET_INVALID" });
  }
  if (budget.reservation?.status === "reserved" && budget.reservation.leaseId === claim.work.leaseId) return Result.fail("执行时间已预留，不能重复预留", { code: "RADAR_EVIDENCE_TIME_BUDGET_INVALID" });
  const limitMs = Math.min(budget.limitMs, durationMs), remainingMs = limitMs - budget.chargedMs;
  if (remainingMs <= 0) return Result.fail("证据执行时间额度已用完，已保存来源保持可用", { code: "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED" });
  const ms = Math.min(attemptMs, remainingMs);
  return Result.ok({ remainingMs: ms, budget: { ...budget, limitMs, chargedMs: budget.chargedMs + ms,
    uncertainMs: budget.uncertainMs + (budget.reservation?.status === "reserved" ? budget.reservation.ms : 0),
    attempts: budget.attempts + 1, reservation: { leaseId: claim.work.leaseId, ms, startedAt: nowMs, status: "reserved" } } });
}
function settleManualEvidenceTimeBudget(budget, leaseId, elapsedMs) {
  if (!budget || budget.reservation?.leaseId !== leaseId || budget.reservation.status !== "reserved"
    || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
    return Result.fail("证据执行时间结算未确认，保留预留用量", { code: "RADAR_EVIDENCE_TIME_SETTLEMENT_INVALID" });
  }
  const actualMs = Math.max(1, Math.ceil(elapsedMs));
  const chargedMs = budget.chargedMs - budget.reservation.ms + actualMs;
  if (!Number.isSafeInteger(chargedMs) || !Number.isSafeInteger(budget.settledMs + actualMs)) {
    return Result.fail("证据执行时间结算越界", { code: "RADAR_EVIDENCE_TIME_SETTLEMENT_INVALID" });
  }
  return Result.ok({ budget: { ...budget, chargedMs, settledMs: budget.settledMs + actualMs,
    reservation: { ...budget.reservation, actualMs, status: "settled" } } });
}
module.exports = { prepareManualEvidenceTimeBudget, settleManualEvidenceTimeBudget };
