"use strict";

const { Result } = require("../shared/result.js");
const { singleLine } = require("../shared/document-analysis-utils.js");

function normalizeAnalysisResume(value = null) {
  const report = String(value?.report || "").trim();
  if (!report) return null;
  return Result.ok({
    report,
    researchPlan: value.researchPlan && typeof value.researchPlan === "object" ? value.researchPlan : {},
    researchDossier: value.researchDossier && typeof value.researchDossier === "object" ? value.researchDossier : {},
    externalSources: Array.isArray(value.externalSources) ? value.externalSources : [],
    sources: Array.isArray(value.sources) ? value.sources : [],
    threadId: singleLine(value.threadId),
    assistantId: singleLine(value.assistantId),
    generation: value.generation && typeof value.generation === "object" ? value.generation : {},
    resumed: true
  });
}

function mergeFactAuditIntoQuality(quality = {}, audit = null) {
  if (!audit) return quality;
  const warnings = [
    ...(quality.warnings || []),
    ...(audit.findings || []).filter((item) => ["medium", "low"].includes(item.severity)).map((item) => item.problem)
  ];
  if (audit.ok) return { ...quality, factAudit: audit, warnings };
  const first = audit.blockingFindings?.[0];
  const auditReason = `事实审计未通过：${first?.problem || "存在高风险事实冲突"}`;
  return {
    ...quality,
    ok: false,
    reason: quality.ok ? auditReason : [quality.reason, auditReason].filter(Boolean).join("；"),
    factAudit: audit,
    warnings
  };
}

module.exports = {
  normalizeAnalysisResume,
  mergeFactAuditIntoQuality
};
