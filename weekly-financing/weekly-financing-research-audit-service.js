"use strict";

const {
  applyAuditBlockingPolicy,
  applyExternalCasePolicy,
  buildAuditEventWhitelist,
  buildFinancingReportFactAuditPrompt,
  createFinancingReportFactAuditService,
  isBlockingAuditIssue,
  normalizeAuditIssues,
  normalizeContentIssues
} = require("../financing-analysis/public.js");

function createWeeklyFinancingResearchAuditService(deps = {}) {
  const service = createFinancingReportFactAuditService(deps);
  const auditReport = (input = {}, context = {}) => service.auditReport({
    ...input,
    reportKind: "weekly",
    variant: input.variant || input.digest?.variant || ""
  }, context);
  return {
    auditReport,
    auditAiReport: auditReport
  };
}

function buildWeeklyFinancingResearchAuditPrompt(input = {}) {
  return buildFinancingReportFactAuditPrompt({
    ...input,
    reportKind: "weekly",
    variant: input.variant || input.digest?.variant || ""
  });
}

module.exports = {
  applyAuditBlockingPolicy,
  applyExternalCasePolicy,
  buildAuditEventWhitelist,
  buildWeeklyFinancingResearchAuditPrompt,
  createWeeklyFinancingResearchAuditService,
  isBlockingAuditIssue,
  normalizeAuditIssues,
  normalizeContentIssues
};
