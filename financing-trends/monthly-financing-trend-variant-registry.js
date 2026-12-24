"use strict";

const { getIndustryResearchProfile } = require("../financing-analysis/public.js");

const MONTHLY_CAPITAL_FLOW_HEADINGS = getIndustryResearchProfile({ cadence: "monthly", variant: "overseas" }).headings;
const MONTHLY_INDUSTRY_HEADINGS = getIndustryResearchProfile({ cadence: "monthly", variant: "ai" }).headings;

const VARIANTS = Object.freeze({
  cn: Object.freeze({
    key: "cn",
    region: "cn",
    topic: "",
    entryTitle: "中国投融资月度趋势观察",
    outputPrefix: "china",
    idPrefix: "china_financing_trend",
    researchTemplate: "china_financing_trend",
    tags: ["投融资速递", "中国融资", "趋势报告"],
    includePublishedUsCompanyRecords: false
  }),
  overseas: Object.freeze({
    key: "overseas",
    region: "overseas",
    topic: "",
    entryTitle: "海外投融资月度趋势观察",
    outputPrefix: "overseas",
    idPrefix: "overseas_financing_monthly_trend",
    researchTemplate: "overseas_financing_monthly_trend",
    tags: ["投融资速递", "海外融资", "月度趋势报告"],
    includePublishedUsCompanyRecords: false,
    requiredHeadings: MONTHLY_CAPITAL_FLOW_HEADINGS,
    legacyRequiredHeadings: [
      "摘要", "样本口径与偏差", "海外融资总体结构", "行业与赛道趋势",
      "轮次与创业阶段", "金额分层与资本集中", "活跃投资机构", "早期创业动向",
      "重点公司观察", "投资含义与反向证据", "风险与待核验信息", "参考来源"
    ]
  }),
  healthcare: Object.freeze({
    key: "healthcare",
    region: "all",
    topic: "healthcare",
    entryTitle: "医疗行业投融资月度趋势观察",
    outputPrefix: "healthcare",
    idPrefix: "healthcare_financing_monthly_trend",
    researchTemplate: "healthcare_financing_monthly_trend",
    tags: ["投融资速递", "医疗健康", "月度趋势报告"],
    includePublishedUsCompanyRecords: true,
    requiredHeadings: MONTHLY_INDUSTRY_HEADINGS,
    legacyRequiredHeadings: [
      "摘要", "样本口径与偏差", "中国医疗融资概览", "海外医疗融资概览",
      "医疗细分赛道趋势", "研发、临床、注册、支付与商业化趋势", "轮次与创业阶段",
      "金额分层与资本集中", "活跃医疗投资机构", "国内与海外医疗投资对比",
      "重点公司与临床商业化观察", "投资含义与反向证据", "风险与待核验信息", "参考来源"
    ]
  }),
  ai: Object.freeze({
    key: "ai",
    region: "all",
    topic: "ai",
    entryTitle: "AI 行业投融资月度趋势观察",
    outputPrefix: "ai",
    idPrefix: "ai_financing_monthly_trend",
    researchTemplate: "ai_financing_monthly_trend",
    tags: ["投融资速递", "人工智能", "月度趋势报告"],
    includePublishedUsCompanyRecords: true,
    requiredHeadings: MONTHLY_INDUSTRY_HEADINGS,
    legacyRequiredHeadings: [
      "摘要", "样本口径与偏差", "中国 AI 融资概览", "海外 AI 融资概览",
      "AI 技术栈与细分赛道", "模型、基础设施、Agent 与应用层趋势", "轮次与创业阶段",
      "金额分层与资本集中", "活跃 AI 投资机构", "国内与海外 AI 投资对比",
      "重点公司与商业化观察", "投资含义与反向证据", "风险与待核验信息", "参考来源"
    ]
  })
});

function normalizeMonthlyFinancingTrendVariant(value = "cn") {
  const normalized = String(value || "cn").trim().toLowerCase();
  if (["overseas", "us", "usa"].includes(normalized)) return "overseas";
  if (["healthcare", "health", "medical", "medtech", "bio", "biotech", "医疗", "医疗健康"].includes(normalized)) return "healthcare";
  if (["ai", "artificial-intelligence", "人工智能", "ai月报"].includes(normalized)) return "ai";
  return "cn";
}

function getMonthlyFinancingTrendVariant(value = "cn") {
  return VARIANTS[normalizeMonthlyFinancingTrendVariant(value)];
}

function listScheduledMonthlyFinancingVariants() {
  return ["cn", "overseas", "healthcare", "ai"];
}

function buildMonthlyFinancingTrendTitle(variant, window = {}) {
  const config = getMonthlyFinancingTrendVariant(variant);
  return `${config.entryTitle}（${window.from || ""} 至 ${window.to || ""}）`;
}

module.exports = {
  buildMonthlyFinancingTrendTitle,
  getMonthlyFinancingTrendVariant,
  listScheduledMonthlyFinancingVariants,
  normalizeMonthlyFinancingTrendVariant
};
