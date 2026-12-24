"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  containsInvestmentAnalysisSelfNarration,
  normalizeInvestmentAnalysisField,
  normalizeInvestmentAnalysisLanguage
} = require("../shared-company/research/investment-analysis-language-normalizer.js");

test("investment analysis language uses source-neutral public wording", () => {
  const result = normalizeInvestmentAnalysisLanguage(
    "官网自述指标增长，公司自述性证据尚未经过独立测评，企业自述目标待验证。"
  );

  assert.equal(result, "官网公开信息指标增长，公开来源中的单方信息尚未经过独立测评，公开来源中的单方信息目标待验证。");
  assert.equal(containsInvestmentAnalysisSelfNarration(result), false);
});

test("investment analysis field normalization does not rewrite unrelated company fields", () => {
  assert.equal(
    normalizeInvestmentAnalysisField("技术与产品壁垒", "公司自述性能提升 2 倍。"),
    "公开来源中的单方信息性能提升 2 倍。"
  );
  assert.equal(
    normalizeInvestmentAnalysisField("公司简介", "公司自述性能提升 2 倍。"),
    "公司自述性能提升 2 倍。"
  );
});
