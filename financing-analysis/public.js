"use strict";

const contract = require("./industry-research-contract.js");
const {
  createIndustryReportQualityService,
  inspectFinalReportArtifact
} = require("./industry-report-quality-service.js");
const { getIndustryResearchProfile } = require("./industry-research-profile-registry.js");
const { formatIndustryResearchPromptContext } = require("./industry-research-prompt-context-formatter.js");
const { createIndustryResearchSnapshotService } = require("./industry-research-snapshot-service.js");
const {
  getFinancingAnalysisDomainFramework
} = require("./financing-investment-analysis-framework.js");
const {
  formatInvestmentThemesForPrompt
} = require("./financing-investment-theme-formatter.js");
const {
  filterFinancingInvestmentThemesForEvents
} = require("./financing-investment-theme-schema.js");
const {
  createFinancingInvestmentThemeService
} = require("./financing-investment-theme-service.js");
const {
  createFinancingReportChartPlanService
} = require("./financing-report-chart-plan-service.js");
const {
  applyAuditBlockingPolicy,
  applyExternalCasePolicy,
  buildAuditEventWhitelist,
  buildFinancingReportFactAuditPrompt,
  createFinancingReportFactAuditService,
  isBlockingAuditIssue,
  normalizeAuditIssues,
  normalizeContentIssues
} = require("./financing-report-fact-audit-service.js");
const {
  resolveAiFinancingLayerLabel
} = require("./financing-report-industry-resolver.js");
const {
  filterHealthcareFinancingEvents,
  isHealthcareFinancingEvent,
  resolveHealthcareCategoryLabel,
  shouldFilterHealthcare
} = require("./healthcare-financing-filter.js");

module.exports = {
  ...contract,
  applyAuditBlockingPolicy,
  applyExternalCasePolicy,
  buildAuditEventWhitelist,
  buildFinancingReportFactAuditPrompt,
  createFinancingInvestmentThemeService,
  createFinancingReportChartPlanService,
  createFinancingReportFactAuditService,
  createIndustryReportQualityService,
  createIndustryResearchSnapshotService,
  filterFinancingInvestmentThemesForEvents,
  filterHealthcareFinancingEvents,
  formatIndustryResearchPromptContext,
  formatInvestmentThemesForPrompt,
  getFinancingAnalysisDomainFramework,
  getIndustryResearchProfile,
  inspectFinalReportArtifact,
  isBlockingAuditIssue,
  isHealthcareFinancingEvent,
  normalizeAuditIssues,
  normalizeContentIssues,
  resolveAiFinancingLayerLabel,
  resolveHealthcareCategoryLabel,
  shouldFilterHealthcare
};
