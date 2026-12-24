"use strict";

const {
  buildFinancingReportFactAuditPrompt,
  createFinancingReportFactAuditService
} = require("../financing-analysis/public.js");

function createMonthlyFinancingResearchAuditService(deps = {}) {
  const service = createFinancingReportFactAuditService(deps);
  return {
    auditReport(input = {}, context = {}) {
      return service.auditReport({
        ...input,
        reportKind: "monthly",
        variant: input.variant || input.digest?.variant || ""
      }, context);
    }
  };
}

function buildMonthlyFinancingResearchAuditPrompt(input = {}) {
  return buildFinancingReportFactAuditPrompt({
    ...input,
    reportKind: "monthly",
    variant: input.variant || input.digest?.variant || ""
  });
}

function buildMonthlyFinancingResearchDecision({ quality = {}, factAudit = null } = {}) {
  const auditAvailable = Boolean(factAudit) && !factAudit.auditUnavailable;
  const auditResult = factAudit || {};
  const blockingIssues = Array.isArray(auditResult.blockingIssues) ? auditResult.blockingIssues : [];
  const contentIssues = Array.isArray(auditResult.contentIssues) ? auditResult.contentIssues : [];
  const issues = Array.isArray(auditResult.issues) ? auditResult.issues : [];
  const warnings = uniqueStrings([
    ...(quality.warnings || []),
    ...(auditResult.warnings || []),
    ...contentIssues.map((issue) => `低价值内容：${issue.message || "待定点改写"}`)
  ]);
  const ok = Boolean(quality.ok) && auditAvailable && blockingIssues.length === 0;
  const passedWithWarnings = ok && (warnings.length > 0 || issues.length > 0 || contentIssues.length > 0);
  const status = ok
    ? (passedWithWarnings ? "completed_with_warnings" : "completed")
    : (!auditAvailable ? "awaiting_reaudit" : "needs_review");
  return {
    ok,
    status,
    quality: {
      ...quality,
      ok,
      passedWithWarnings,
      warnings,
      contentIssues,
      factAudit: {
        available: auditAvailable,
        issues,
        blockingIssues,
        warnings: auditResult.warnings || []
      },
      reason: ok ? "" : failureReason(quality, auditAvailable, blockingIssues)
    },
    error: ok ? "" : failureReason(quality, auditAvailable, blockingIssues)
  };
}

function failureReason(quality, auditAvailable, blockingIssues) {
  if (!auditAvailable) return "融资月报事实审计不可用";
  if (blockingIssues.length) return `存在 ${blockingIssues.length} 个已确认的关键融资事实阻断`;
  return quality.reason || "融资月报研究质量未通过";
}

function uniqueStrings(values = []) {
  return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
}

module.exports = {
  buildMonthlyFinancingResearchAuditPrompt,
  buildMonthlyFinancingResearchDecision,
  createMonthlyFinancingResearchAuditService
};
