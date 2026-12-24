"use strict";
const { reserveManualEvidenceRecovery } = require("./manual-evidence-recovery-policy.js");
function buildManualEvidenceStatus(candidate = {}, { enabled = false, nowMs = Date.now() } = {}) {
  const work = candidate.workflowWork || {}, checkpoint = work.checkpoint || {};
  const stage = checkpoint.manualEvidence || {}, recovery = checkpoint.manualEvidenceRecovery || {};
  const receipt = stage.receipt || candidate.manualEvidenceReceipt;
  if (!checkpoint.manualEvidence && !receipt) return null;
  const base = { sourceCount: checkpoint.manualEvidenceProgress?.completed?.length ?? receipt?.sourceCount ?? null,
    attempts: Number(recovery.attempts || 0), error: stage.error || "", receipt: receipt || null };
  const state = (value, label, detail = "", nextRetryAt = "") => ({ ...base, state: value, label, detail, nextRetryAt });
  if (["published", "archived"].includes(candidate.workflow?.outcome)) return state("closed", "证据处理已结束");
  if (work.purpose === "evaluate_manual_evidence" && work.leaseId && Date.parse(work.leaseExpiresAt) > nowMs) {
    return state("running", "证据处理中", "正在抓取或评估，已确认的来源会保留。");
  }
  if (stage.stage === "evaluated") return receipt?.outcome === "ready_for_ingest" || candidate.manualEvidenceEvaluation?.ready === true
    ? state("ready", "证据评估已通过", "等待自动入库。")
    : state("insufficient", "来源已保存，仍需补证据", candidate.manualEvidenceEvaluation?.missing?.join("、") || "评估已完成，可补充新来源后再次评估。");
  if (["MODEL_BUDGET_EXHAUSTED", "MODEL_OPERATION_BUDGET_EXHAUSTED", "RADAR_EVIDENCE_FETCH_BUDGET_EXHAUSTED", "RADAR_EVIDENCE_TIME_BUDGET_EXHAUSTED"].includes(stage.code)) {
    return state("budget-exhausted", "额度已用完", "已保存来源；需核验用量后再安排处理，重复点击不会补充额度。");
  }
  if (["RADAR_MANUAL_EVIDENCE_HISTORY_REQUIRED", "RADAR_EVIDENCE_FETCH_HISTORY_REQUIRED", "RADAR_EVIDENCE_TIME_HISTORY_REQUIRED"].includes(stage.code)) {
    return state("history-required", "历史用量待核验", "已保存来源，核验前不再自动调用模型或抓取。");
  }
  if (base.attempts >= 3) return state("retry-exhausted", "自动重试次数已用完", "已保存来源和失败原因，可检查来源后再安排处理。");
  if (!enabled || enabled === "0") return state("paused", "自动处理已暂停", "启用融资雷达后继续检查待处理请求。");
  if (work.leaseId && Date.parse(work.leaseExpiresAt) > nowMs) return state("waiting", "等待当前任务结束");
  const next = Number(recovery.nextAttemptAt || 0);
  if (!Number.isFinite(next) || Math.abs(next) > 8640000000000000) return state("waiting", "等待核验重试时间");
  const request = checkpoint.manualEvidenceRequest;
  if (request?.mode === "reevaluate" && ["ref", "digest", "byteSize"].some(key => request.sourceSnapshot?.[key] !== candidate.sourceTextSnapshot?.[key])) {
    return state("source-changed", "来源已更新，等待重新评估", "之前请求的来源版本已变化，请重新评估已保存证据。");
  }
  if (!reserveManualEvidenceRecovery(checkpoint, Math.max(nowMs, next)).ok) {
    return state("waiting", "等待核验恢复条件", "已保留来源及失败原因，当前请求尚不能自动续跑。");
  }
  return next > nowMs ? state("scheduled", "等待自动重试", "恢复时复用已保存来源。", new Date(next).toISOString())
    : state("queued", "等待后台续跑", "后台轮询时处理，复用已保存来源。");
}
module.exports = { buildManualEvidenceStatus };
