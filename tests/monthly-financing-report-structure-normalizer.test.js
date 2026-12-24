"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  placeKnownBiasesUnderRisks
} = require("../financing-trends/monthly-financing-report-structure-normalizer.js");

test("monthly report structure moves known biases into the later risk section", () => {
  const report = [
    "# 摘要",
    "摘要正文。",
    "",
    "# 样本口径与偏差",
    "## 样本来源与覆盖范围",
    "系统库内样本。",
    "",
    "## 已知偏差",
    "金额披露样本偏向成熟轮次。",
    "",
    "## 统计口径说明",
    "未披露金额不计为零。",
    "",
    "# 风险与待核验信息",
    "个别交易轮次仍待交叉核验。",
    "",
    "# 参考来源",
    "https://example.com"
  ].join("\n");

  const normalized = placeKnownBiasesUnderRisks(report);
  const sampleStart = normalized.indexOf("# 样本口径与偏差");
  const riskStart = normalized.indexOf("# 风险与待核验信息");
  const biasStart = normalized.indexOf("## 已知偏差");

  assert.ok(sampleStart < riskStart);
  assert.ok(riskStart < biasStart);
  assert.match(normalized, /# 样本口径与偏差[\s\S]*## 统计口径说明/);
  assert.equal((normalized.match(/^## 已知偏差$/gm) || []).length, 1);
  assert.equal(placeKnownBiasesUnderRisks(normalized), normalized);
});

test("monthly report structure keeps the later known-bias section when both locations exist", () => {
  const normalized = placeKnownBiasesUnderRisks([
    "# 样本口径与偏差",
    "## 已知偏差",
    "早期重复内容。",
    "",
    "# 风险与待核验信息",
    "## 已知偏差",
    "保留后置内容。",
    "",
    "# 参考来源",
    "https://example.com"
  ].join("\n"));

  assert.doesNotMatch(normalized, /早期重复内容/);
  assert.match(normalized, /保留后置内容/);
  assert.equal((normalized.match(/^## 已知偏差$/gm) || []).length, 1);
});

test("monthly report structure does not infer a bias section from body text", () => {
  const report = [
    "# 样本口径与偏差",
    "正文提到已知偏差，但没有独立小节。",
    "# 风险与待核验信息",
    "暂无。"
  ].join("\n");

  assert.equal(placeKnownBiasesUnderRisks(report), report);
});
