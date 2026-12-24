"use strict";

const { isManualEvidenceRecoveryBlocked } = require("./manual-evidence-recovery-policy.js");
const { Result } = require("../shared/result.js");
const { observeModelCall } = require("../shared/model-call-observation.js");

function createManualEvidenceUrlAction(deps = {}) {
  const {
    manualEvidenceWorkService,
    getEditableRuntimeConfig,
    getRuntimeCrawlerConfig,
    manualEvidenceUrlService,
    audit,
    getStatus,
    mode = "submit"
  } = deps;

  return async function submitEvidenceUrls(payload = {}, execution = {}) {
    const targetId = String(payload.candidateId || "").trim();
    const runtime = getEditableRuntimeConfig(getRuntimeCrawlerConfig());
    const config = runtime.financingRadar || {};
    if (!targetId) return Result.fail("缺少候选 ID。");
    if (!manualEvidenceWorkService?.run) return Result.fail("补充证据执行服务不可用", { code: "RADAR_MANUAL_EVIDENCE_UNAVAILABLE" });
    const supplement = await manualEvidenceWorkService.run(targetId, (candidate, context) => mode === "reevaluate"
      ? manualEvidenceUrlService.reevaluateCandidateEvidence(candidate, config, context)
      : manualEvidenceUrlService.supplementCandidateEvidence(candidate, { urls: payload.urls, urlText: payload.urlText || payload.url || "" }, config, context), execution);
    if (!supplement?.ok) return supplement;
    const changed = 1;
    const observation = { modelCallWarnings: [] };
    await observeModelCall(observation, "MANUAL_EVIDENCE_ACTION_AUDIT_UNCONFIRMED", () => audit.record(mode === "reevaluate" ? "financing.radar.manual_evidence_reevaluation" : "financing.radar.manual_evidence_urls", {
      actor: payload.actor || "融资雷达管理",
      candidateId: targetId,
      changed,
      urls: supplement?.urls || [],
      fetched: supplement?.pages?.length || 0,
      failures: supplement?.failures || [],
      ready: Boolean(supplement?.ready),
      error: supplement?.ok === false ? supplement.error || "" : ""
    }));
    const status = await observeModelCall(observation, "MANUAL_EVIDENCE_STATUS_REFRESH_FAILED", getStatus);
    return {
      ...(status.ok ? status.value : {}),
      ok: true,
      candidateId: targetId,
      receipt: supplement.receipt || null,
      action: mode === "reevaluate" ? "reevaluate-evidence" : "submit-evidence-urls",
      message: supplement?.evaluation?.status === "failed"
        ? `补充来源已保存，证据评估失败：${supplement.evaluation.error || "未知错误"}。${isManualEvidenceRecoveryBlocked(supplement.evaluation.code) ? "自动处理已停止，需核验用量或预算记录；已有来源保持可用。" : "系统将按剩余预算和重试上限继续处理。"}`
        : supplement?.ready
          ? `已评估 ${supplement.pages.length} 个补充来源，候选已重新进入自动入库队列。`
          : `已保存并评估 ${supplement.pages.length} 个补充来源，但仍缺少：${supplement?.evaluation?.missing?.join("、") || supplement?.candidate?.sourceEvidenceHydrationError || "可核验证据"}。`,
      ...(observation.modelCallWarnings.length ? { warnings: observation.modelCallWarnings } : {})
    };
  };
}

module.exports = {
  createManualEvidenceUrlAction
};
