/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { Result } = require("../../shared/result.js");

const { buildWeeklyDigest } = require("../../weekly-financing/weekly-financing-digest-service.js");

const {
  createWeeklyFinancingResearchService,
  buildWeeklyFinancingResearchPrompt,
  inspectWeeklyResearchReport
} = require("../../weekly-financing/weekly-financing-research-service.js");

const {
  normalizeWeeklyResearchReportHeadings
} = require("../../weekly-financing/weekly-financing-research-quality.js");

const { validAiReport } = require("./weekly-financing-ai-fixtures.js");

const events = [{
  region: "CN",
  companyName: "可立点科技",
  displayName: "可立点科技",
  industry: "机器人",
  financingDate: "2026-07-02",
  financingRound: "战略融资",
  financingAmount: "未披露",
  investors: ["力合科创"],
  summary: "面向银发经济的具身智能机器人公司。",
  sourceUrls: ["https://example.cn/news"],
  evidenceLevel: "strong",
  status: "published"
}, {
  region: "OVERSEAS",
  companyName: "Example AI",
  displayName: "Example AI",
  industry: "AI infrastructure",
  financingDate: "2026-07-01",
  financingRound: "Series A",
  financingAmount: "$20M",
  investors: ["Alpha Ventures"],
  summary: "Builds deployment tooling for AI agents.",
  sourceUrls: ["https://example.com/funding"],
  evidenceLevel: "strong",
  status: "published"
}, {
  region: "OVERSEAS",
  companyName: "AgentOps",
  displayName: "AgentOps",
  industry: "AI agents",
  financingDate: "2026-07-01",
  financingRound: "Seed",
  financingAmount: "$5M",
  investors: ["Alpha Ventures", "Seed Fund"],
  summary: "Builds workflow automation agents for operations teams.",
  sourceUrls: ["https://example.com/agentops"],
  evidenceLevel: "strong",
  status: "published"
}];

const cleanResearchAuditService = {
  auditReport: async () => ({
    auditUnavailable: false,
    issues: [],
    blockingIssues: [],
    contentIssues: [],
    warnings: []
  })
};

function buildValidCompareReport() {
  return [
    "# 摘要",
    "本周融资活跃。",
    "# 海外大额融资Top 10",
    "# 中国大额融资Top 10",
    "# 海外Seed和A轮创业动向",
    "# 中国Seed和A轮创业动向",
    "# 国内与海外投资趋势对比",
    "# 专题方向与机构信号",
    "# 风险与待核验信息",
    "# 参考来源",
    "- https://example.com/funding"
  ].join("\n");
}

module.exports = { test, assert, Result, buildWeeklyDigest, createWeeklyFinancingResearchService, buildWeeklyFinancingResearchPrompt, inspectWeeklyResearchReport, normalizeWeeklyResearchReportHeadings, validAiReport, events, cleanResearchAuditService, buildValidCompareReport };
