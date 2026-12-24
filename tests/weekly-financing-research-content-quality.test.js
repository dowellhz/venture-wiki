"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  inspectWeeklyFinancingResearchContent
} = require("../weekly-financing/weekly-financing-research-content-quality.js");

test("weekly financing content quality exposes fallback boilerplate and unanswered research", () => {
  const repeated = "该公司是基础设施投资延伸的证据样本，但客户、收入、留存、毛利和竞争壁垒仍需独立验证。";
  const report = [
    "**投资判断：** 该公司是‘AI基础设施投资向网络延伸’的证据样本。",
    "**结论边界：** 融资事实已具备基础材料，但客户、收入、留存、毛利和竞争壁垒仍需独立验证。",
    "行业研究问题：AI 网络市场规模和增长预测。",
    "研究状态：已有方向的结构变化，深度研究服务不可用时不得升级为确定性趋势。",
    repeated,
    repeated,
    repeated
  ].join("\n\n");

  const issues = inspectWeeklyFinancingResearchContent(report);

  assert.deepEqual(new Set(issues.map((item) => item.type)), new Set([
    "boilerplate",
    "unanswered_research",
    "repetition"
  ]));
  assert.ok(issues.some((item) => /研究问题/.test(item.message)));
  assert.ok(issues.some((item) => /重复 3 次/.test(item.message)));
});

test("weekly financing content quality detects repeated evidence-role labels", () => {
  const report = [
    "**证据角色：** 支持判断一。**结论边界：** 仍可能受价格变化影响。",
    "**证据角色：** 反驳判断二。**结论边界：** 仍可能受供给变化影响。",
    "**证据角色：** 限定判断三。**结论边界：** 仍可能受政策变化影响。"
  ].join("\n\n");

  const issues = inspectWeeklyFinancingResearchContent(report);

  assert.equal(issues.filter((item) => item.type === "boilerplate").length, 2);
  assert.ok(issues.some((item) => /证据角色/.test(item.message)));
  assert.ok(issues.some((item) => /结论边界/.test(item.message)));
});
