/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
"use strict";

const assert = require("node:assert/strict");

const test = require("node:test");

const { Result } = require("../../shared/result.js");

const { investmentFieldTaxonomy } = require("../../shared/shared-config.js");

const {
  getCompanyDirectoryClassificationSignature
} = require("../../shared/company-investment-category-matcher.js");

const {
  buildWeeklyDigest
} = require("../../weekly-financing/weekly-financing-digest-service.js");

const {
  renderWeeklyDigestMarkdown
} = require("../../weekly-financing/weekly-financing-email-renderer.js");

const {
  buildWeeklyFinancingResearchPrompt
} = require("../../weekly-financing/weekly-financing-research-prompt.js");

const {
  buildWeeklyInvestmentHistoricalBaseline
} = require("../../weekly-financing/weekly-financing-investment-theme-step.js");

const {
  inspectWeeklyResearchReport,
  normalizeWeeklyResearchReportHeadings
} = require("../../weekly-financing/weekly-financing-research-quality.js");

const {
  selectInvestmentManagerFocusEvents
} = require("../../weekly-financing/weekly-financing-ai-research-fallback.js");

const {
  buildAiWeeklyResearchRepairPrompt,
  createWeeklyFinancingResearchService
} = require("../../weekly-financing/weekly-financing-research-service.js");

const {
  collectWeeklyFinancingEntityIsolations,
  filterIsolatedResearchSources,
  isolateWeeklyFinancingDigest
} = require("../../weekly-financing/weekly-financing-entity-isolation-service.js");

const {
  projectWeeklyFinancingTopicEvidence
} = require("../../weekly-financing/topic-evidence.js");

const {
  createWeeklyAiEventClassificationService
} = require("../../weekly-financing/weekly-ai-event-classification-service.js");

const {
  getWeeklyFinancingVariant,
  listScheduledWeeklyFinancingVariants,
  normalizeWeeklyFinancingVariant
} = require("../../weekly-financing/weekly-financing-variant-registry.js");

const {
  aiEvent,
  validAiReport
} = require("./weekly-financing-ai-fixtures.js");

function mixedThemeAnalysis() {
  return {
    version: "1",
    status: "generated",
    reportKind: "weekly",
    variant: "ai",
    hasHistoricalBaseline: false,
    themes: [{
      id: "mixed_theme",
      name: "跨区域应用融资共性",
      maturity: "candidate_new_direction",
      confidence: 0.7,
      eventIds: ["trusted", "confused"],
      commonalityDimensions: ["product"],
      sharedPattern: "星火智能与 Mirae 均强调应用交付",
      trendInterpretation: "资本可能关注应用交付",
      whyNowHypotheses: ["待研究"],
      investorImplication: "观察交付质量",
      counterSignals: ["Mirae 主体可能混淆"],
      trackingTriggers: ["核验主体"],
      researchBrief: {}
    }],
    warnings: [],
    generatedAt: "2026-07-27T00:00:00.000Z"
  };
}

function themeAnalysis({ eventIds, companyNames }) {
  return {
    version: "1",
    status: "generated",
    reportKind: "weekly",
    variant: "ai",
    hasHistoricalBaseline: false,
    themes: [{
      id: "workflow_delivery",
      name: "企业 AI 从能力展示转向工作流交付",
      maturity: "candidate_new_direction",
      confidence: 0.76,
      eventIds,
      companyNames,
      commonalityDimensions: ["product", "customer", "commercialization"],
      sharedPattern: "多家公司把融资后的重点放在工作流交付与客户采用",
      trendInterpretation: "资本关注点可能由模型能力转向商业兑现",
      whyNowHypotheses: ["推理成本下降"],
      investorImplication: "优先观察标准化交付和持续付费能力",
      counterSignals: ["收入仍主要依赖一次性定制"],
      trackingTriggers: ["出现可核验续费率和交付毛利"],
      researchBrief: {
        definitionQuestions: ["工作流交付的产品边界是什么"],
        demandQuestions: ["企业预算是否从试验转向生产部署"],
        valueChainQuestions: ["价值沉淀在模型还是工作流数据"],
        commercializationQuestions: ["续费和交付毛利是否改善"],
        competitionQuestions: ["传统 SaaS 是否构成替代"],
        preferredSourceTypes: ["客户案例", "产品文档"]
      }
    }],
    warnings: [],
    generatedAt: "2026-08-03T00:00:00.000Z"
  };
}

module.exports = { assert, test, Result, investmentFieldTaxonomy, getCompanyDirectoryClassificationSignature, buildWeeklyDigest, renderWeeklyDigestMarkdown, buildWeeklyFinancingResearchPrompt, buildWeeklyInvestmentHistoricalBaseline, inspectWeeklyResearchReport, normalizeWeeklyResearchReportHeadings, selectInvestmentManagerFocusEvents, buildAiWeeklyResearchRepairPrompt, createWeeklyFinancingResearchService, collectWeeklyFinancingEntityIsolations, filterIsolatedResearchSources, isolateWeeklyFinancingDigest, projectWeeklyFinancingTopicEvidence, createWeeklyAiEventClassificationService, getWeeklyFinancingVariant, listScheduledWeeklyFinancingVariants, normalizeWeeklyFinancingVariant, aiEvent, validAiReport, mixedThemeAnalysis, themeAnalysis };
