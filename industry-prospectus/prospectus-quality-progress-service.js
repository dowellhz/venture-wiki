"use strict";

function reportProspectusQualityProgress(context, quality = {}, options = {}) {
  const blockingFindings = quality.factAudit?.blockingFindings || [];
  const warnings = quality.warnings || [];
  context.jobContext?.reportProgress?.({
    stage: "prospectus-quality",
    stageIndex: 4,
    status: quality.ok ? "success" : "warning",
    message: quality.ok
      ? "招股书解读质量检查通过。"
      : (options.reviewDisposition?.approvalBlocked
        ? "招股书解读存在致命事实问题，将保留为发布阻断草稿。"
        : (options.final ? "非致命质量问题已记录为警告，继续自动发布。" : "招股书解读需要自动修复。")),
    detail: quality.ok ? `${warnings.length} 项非阻断提示。` : (quality.reason || "质量检查未通过"),
    monitor: {
      kind: "prospectus",
      activity: "quality_gate",
      phase: options.phase || "quality_check",
      repairAttempt: Number(options.repairAttempt || 0),
      passed: Boolean(quality.ok),
      blockingFindingCount: blockingFindings.length,
      warningCount: warnings.length,
      final: Boolean(options.final),
      reviewStatus: options.reviewDisposition?.status || "",
      approvalBlocked: Boolean(options.reviewDisposition?.approvalBlocked),
      qualitySeverity: options.reviewDisposition?.qualityDecision?.severity || "",
      fatalFindingCount: Number(options.qualityMetrics?.fatalFindingCount || options.reviewDisposition?.qualityMetrics?.fatalFindingCount || 0),
      repairSuccessRate: options.qualityMetrics?.repairSuccessRate ?? options.reviewDisposition?.qualityMetrics?.repairSuccessRate ?? null,
      autoAssemblyPreventedBlock: Boolean(options.qualityMetrics?.autoAssemblyPreventedBlock || options.reviewDisposition?.qualityMetrics?.autoAssemblyPreventedBlock)
    }
  });
}

module.exports = { reportProspectusQualityProgress };
