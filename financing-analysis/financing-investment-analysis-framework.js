"use strict";

const FRAMEWORK_ID = "vc-financing-analysis-v1";

const CORE_SECTIONS = Object.freeze([
  "sample_boundary",
  "capital_structure",
  "theme_commonalities",
  "industry_causal_analysis",
  "investment_implications",
  "evidence_and_confidence"
]);

const EVIDENCE_LEVELS = Object.freeze([
  "fact",
  "sample",
  "historical",
  "researched"
]);

const DYNAMIC_LENSES = Object.freeze([
  "technology_value_chain",
  "customer_budget_procurement",
  "commercialization_unit_economics",
  "technology_maturity",
  "capital_intensity_supply_chain",
  "strategic_investor_validation",
  "competition_moat",
  "regulation_payment",
  "valuation_exit_cycle"
]);

const DOMAIN_FRAMEWORKS = Object.freeze({
  healthcare: Object.freeze({
    primaryStructure: "药物与治疗、器械与诊断、研发工具、医疗服务与数字医疗",
    analysisAxes: Object.freeze([
      "研发、临床、注册、生产、准入、支付与商业化阶段",
      "技术平台与单一资产、产品销售与耗材、服务收费与支付方等商业模式",
      "临床价值、监管路径、采购决策与可复制交付",
      "资本需求、关键里程碑、失败风险与价值兑现路径"
    ])
  })
});

function getFinancingAnalysisCadence(reportKind = "weekly") {
  if (String(reportKind || "").trim().toLowerCase() === "monthly") {
    return {
      reportKind: "monthly",
      baselineWindow: "过去3至6个月",
      emphasis: ["结构变化", "持续性", "价值链迁移"],
      maxThemes: 5,
      maxInsightCandidates: 10,
      maxLenses: 5
    };
  }
  return {
    reportKind: "weekly",
    baselineWindow: "过去4至8周",
    emphasis: ["边际变化", "异常信号", "短期资本结构"],
    maxThemes: 5,
    maxInsightCandidates: 8,
    maxLenses: 4
  };
}

function getFinancingAnalysisDomainFramework(variant = "") {
  const key = String(variant || "").trim().toLowerCase();
  return DOMAIN_FRAMEWORKS[key] || null;
}

module.exports = {
  CORE_SECTIONS,
  DOMAIN_FRAMEWORKS,
  DYNAMIC_LENSES,
  EVIDENCE_LEVELS,
  FRAMEWORK_ID,
  getFinancingAnalysisCadence,
  getFinancingAnalysisDomainFramework
};
