"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  CORE_SECTIONS,
  DYNAMIC_LENSES,
  FRAMEWORK_ID,
  getFinancingAnalysisCadence,
  getFinancingAnalysisDomainFramework
} = require("../financing-analysis/financing-investment-analysis-framework.js");
const {
  buildFinancingInvestmentThemePrompt,
  buildSampleSummary
} = require("../financing-analysis/financing-investment-theme-prompt.js");

test("financing analysis framework keeps one stable core with cadence-specific limits", () => {
  assert.equal(FRAMEWORK_ID, "vc-financing-analysis-v1");
  assert.deepEqual(CORE_SECTIONS, [
    "sample_boundary",
    "capital_structure",
    "theme_commonalities",
    "industry_causal_analysis",
    "investment_implications",
    "evidence_and_confidence"
  ]);
  assert.ok(DYNAMIC_LENSES.includes("commercialization_unit_economics"));
  assert.equal(getFinancingAnalysisCadence("weekly").maxThemes, 5);
  assert.equal(getFinancingAnalysisCadence("weekly").maxInsightCandidates, 8);
  assert.equal(getFinancingAnalysisCadence("monthly").maxThemes, 5);
  assert.equal(getFinancingAnalysisCadence("monthly").maxInsightCandidates, 10);
  assert.equal(getFinancingAnalysisCadence("weekly").baselineWindow, "过去4至8周");
  assert.equal(getFinancingAnalysisCadence("monthly").baselineWindow, "过去3至6个月");
  assert.match(getFinancingAnalysisDomainFramework("healthcare").primaryStructure, /药物与治疗/);
  assert.match(getFinancingAnalysisDomainFramework("healthcare").analysisAxes.join(" "), /研发、临床、注册/);
});

test("healthcare theme planning receives medical subsector structure instead of an empty AI layer summary", () => {
  const events = [{
    id: "medical_device_1",
    companyName: "器械公司",
    region: "CN",
    financingRound: "A轮",
    financingAmount: "1亿元人民币",
    topicClassification: {
      topic: "healthcare",
      subSector: "医疗健康 / 医疗器械"
    }
  }, {
    id: "drug_1",
    companyName: "创新药公司",
    region: "OVERSEAS",
    financingRound: "Series B",
    financingAmount: "$30M",
    topicClassification: {
      topic: "healthcare",
      subSector: "医疗健康 / 创新药"
    }
  }];

  const summary = buildSampleSummary(events, { variant: "healthcare" });
  const prompt = buildFinancingInvestmentThemePrompt({ events, reportKind: "monthly", variant: "healthcare" });

  assert.deepEqual(summary.subSectorCounts, {
    "医疗健康 / 医疗器械": 1,
    "医疗健康 / 创新药": 1
  });
  assert.equal(Object.hasOwn(summary, "layerCounts"), false);
  assert.match(prompt, /"subSectorCounts"/);
  assert.match(prompt, /临床价值、监管路径、采购决策与可复制交付/);
  assert.match(prompt, /不得只按公司或宽泛行业标签罗列融资事件/);
});

test("financing analysis prompt supplies deterministic sample facts and forbids task lists", () => {
  const events = [{
    id: "event_1",
    companyName: "Alpha AI",
    region: "OVERSEAS",
    financingRound: "Series A",
    financingAmount: "$10M",
    investors: ["Fund A"],
    topicClassification: { layer: "agent" }
  }, {
    id: "event_2",
    companyName: "Beta AI",
    region: "CN",
    financingRound: "天使轮",
    financingAmount: "未披露",
    investors: []
  }];
  const summary = buildSampleSummary(events);
  const prompt = buildFinancingInvestmentThemePrompt({ events, reportKind: "weekly", variant: "ai" });

  assert.equal(summary.eventCount, 2);
  assert.equal(summary.disclosedAmountCount, 1);
  assert.equal(summary.investorDisclosedCount, 1);
  assert.match(prompt, /禁止生成下周跟踪清单/);
  assert.match(prompt, /单期共性不得直接写成长期趋势/);
  assert.match(prompt, /commercialization_unit_economics/);
  assert.match(prompt, /"eventCount":2/);
});
