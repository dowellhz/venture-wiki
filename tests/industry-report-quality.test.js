"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  inspectIndustryReportQuality
} = require("../report/industry-research-service.js");

test("industry report quality rejects thin reports", () => {
  const quality = inspectIndustryReportQuality("# 摘要\n太短");
  assert.equal(quality.ok, false);
  assert.match(quality.reason, /过短/);
  assert.equal(quality.profile, "industry_publish");
  assert.equal(quality.findings[0].code, "report_too_short");
});

test("industry report quality downgrades legacy layout repair issues to warnings", () => {
  const quality = inspectIndustryReportQuality("# 摘要\n太短", "industry_overview", {
    profile: "layout_repair"
  });

  assert.equal(quality.ok, true);
  assert.equal(quality.profile, "layout_repair");
  assert.equal(quality.findings[0].severity, "warn");
  assert.equal(quality.legacyWarnings[0].code, "report_too_short");
});

test("industry report quality accepts sufficiently structured reports", () => {
  const quality = inspectIndustryReportQuality(buildIndustryReport("扩展正文。".repeat(240)));
  assert.equal(quality.ok, true);
  assert.equal(quality.presentSections.length, 9);
});

test("industry report quality rejects abruptly truncated reports", () => {
  const report = `${buildIndustryReport("扩展正文。".repeat(120))}\n\n2. 对`;
  const quality = inspectIndustryReportQuality(report);
  assert.equal(quality.ok, false);
  assert.match(quality.reason, /截断/);
});

test("industry report quality rejects short unfinished tail lines", () => {
  const base = buildIndustryReport("扩展正文。".repeat(240));

  assert.equal(inspectIndustryReportQuality(`${base}\n\n传统显式模型在`).ok, false);
  assert.equal(inspectIndustryReportQuality(`${base}\n\n**判断依据**：行业竞争加剧导致获客`).ok, false);
});

test("industry report quality accepts reports ending with a source url", () => {
  const report = buildIndustryReport("扩展正文。".repeat(120), "https://example.com/report");
  assert.equal(inspectIndustryReportQuality(report).ok, true);
});

test("industry report quality accepts paper analysis template", () => {
  const report = [
    "# 30秒结论",
    "论文类型：实证机器学习。论文原文事实：Page 1 显示该方法提升效率。",
    "# 研究问题与现有缺口",
    "论文原文事实：现有方法无法同时兼顾效率与泛化。",
    "# 核心机制与工作流程",
    "论文原文事实：Page 1 描述该方法把输入拆解后交给核心模块处理，再输出结果。",
    "# 关键结论与成立条件",
    "论文原文事实：效率结论只在论文数据、baseline 和指标范围内成立。",
    "# 证据强度与验证范围",
    "论文原文事实：有定量实验和对照实验，但泛化仍有限。",
    "# 局限、反例与未验证问题",
    "系统推断：可复现性、失败样本和工程代价仍需验证。",
    "# 工程、行业与商业化启发",
    "外部资料补充：https://example.com/source 显示方向重要。系统推断：可能改变行业研发流程，目前处于实验室验证阶段。",
    "# 影响力与引用情况",
    "引用数：暂未获取。",
    "# 最终评价与跟踪建议",
    "系统推断：早期但有价值，值得跟踪后续复现实验。",
    "# 参考来源",
    "https://example.com/paper.pdf",
    "扩展正文。".repeat(160)
  ].join("\n\n");
  assert.equal(inspectIndustryReportQuality(report, "paper_analysis").ok, true);
});

function buildIndustryReport(referenceBody, sourceUrl = "") {
  return [
    "# 摘要",
    "摘要正文。",
    "# 行业定义",
    "行业定义正文。",
    "# 行业规模",
    "行业规模正文。",
    "# 产业链结构",
    "产业链结构正文。",
    "# 主要玩家",
    "主要玩家正文。",
    "# 市场趋势",
    "市场趋势正文。",
    "# 技术变化",
    "技术变化正文。",
    "# 政策环境",
    "政策环境正文。",
    "# 投资机会",
    "投资机会正文。",
    "# 风险因素",
    "风险因素正文。",
    "# 参考来源",
    referenceBody,
    sourceUrl || "https://example.com/report"
  ].join("\n\n");
}
