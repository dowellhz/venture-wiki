"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createIndustryReportQualityService,
  getIndustryResearchProfile
} = require("../financing-analysis/public.js");
const {
  inspectFinalReportArtifact
} = require("../financing-analysis/industry-report-quality-service.js");

function completeReport(profile) {
  return profile.headings.map((heading) => [
    `# ${heading}`,
    `${"这一节给出结构化行业证据、原因解释、价值获取机制与反向证据。".repeat(5)} [来源](https://example.com/source)。`
  ].join("\n\n")).join("\n\n");
}

test("industry report quality accepts a complete final report", () => {
  const profile = getIndustryResearchProfile({ reportKind: "weekly", variant: "ai" });
  const result = createIndustryReportQualityService().inspectReport({
    report: completeReport(profile),
    profile,
    hasHistoricalBaseline: true
  });
  assert.equal(result.decision, "publish");
  assert.equal(result.blockingFindings.length, 0);
});

test("industry report quality blocks a research guide even when all headings exist", () => {
  const profile = getIndustryResearchProfile({ reportKind: "monthly", variant: "ai" });
  const report = [
    "# AI 行业研究报告撰写研究指引",
    "本文件是写作指引，不是最终报告本身。",
    completeReport(profile)
  ].join("\n\n");
  const result = createIndustryReportQualityService().inspectReport({ report, profile });
  assert.equal(result.decision, "repair");
  assert.ok(result.blockingFindings.some((finding) => finding.code === "artifact_research_guide"));
  assert.ok(result.blockingFindings.some((finding) => finding.code === "artifact_not_final_report"));
});

test("industry report quality blocks token and incomplete-ending truncation", () => {
  const profile = getIndustryResearchProfile({ reportKind: "weekly", variant: "compare" });
  const report = `${completeReport(profile).replace(/。\s*$/u, "")}正文在这里突然中断，且后续关键证据、判断边界、反向情景、可观察指标与来源索引都没有生成完成`;
  const result = createIndustryReportQualityService().inspectReport({
    report,
    profile,
    generation: { finishReason: "length" }
  });
  assert.equal(result.decision, "repair");
  assert.ok(result.blockingFindings.some((finding) => finding.code === "generation_length_truncated"));
  assert.ok(result.blockingFindings.some((finding) => finding.code === "report_incomplete_ending"));
});

test("industry report quality accepts a numbered source citation ending in a URL", () => {
  for (const sourceLine of [
    "[33] U.S. Food and Drug Administration: https://www.fda.gov/",
    "80. Markets Insider — Spout Raises $2M Strategic Round: https://markets.businessinsider.com/news/stocks/spout-raises-2m-strategic-round-1036630861",
    "2) European Commission: https://commission.europa.eu/"
  ]) {
    const report = ["# 参考来源", sourceLine].join("\n");
    assert.deepEqual(inspectFinalReportArtifact(report), {
      ok: true,
      blockingFindings: [],
      reason: ""
    });
  }
});
