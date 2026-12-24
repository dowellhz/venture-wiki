"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  INDUSTRY_REPORT_SECTIONS,
  buildIndustryStyleRequirements,
  hasAbruptEnding,
  inspectIndustryReportDepth
} = require("../meeting-prep/meeting-prep-report-profile.js");

test("meeting prep industry profile covers company, market, technology and diligence", () => {
  assert.ok(INDUSTRY_REPORT_SECTIONS.includes("市场定义、规模与增长驱动"));
  assert.ok(INDUSTRY_REPORT_SECTIONS.includes("竞争格局与可比公司"));
  assert.ok(INDUSTRY_REPORT_SECTIONS.includes("会面问题与尽调清单"));
  assert.ok(buildIndustryStyleRequirements().some((item) => item.includes("统计口径")));
});

test("meeting prep industry profile detects a structurally complete report", () => {
  const report = INDUSTRY_REPORT_SECTIONS
    .map((section) => `# ${section}\n\n${"研究内容。".repeat(120)}`)
    .join("\n\n");
  const result = inspectIndustryReportDepth(report);
  assert.equal(result.fatallyShort, false);
  assert.equal(result.structurallyThin, false);
  assert.equal(result.missingSections.length, 0);
  assert.equal(result.abruptlyTruncated, false);
});

test("meeting prep industry profile detects reports cut off at a heading", () => {
  const report = [
    "# 执行摘要与核心结论",
    "研究结论完整。",
    "### 商业模式"
  ].join("\n\n");
  const result = inspectIndustryReportDepth(report);
  assert.equal(result.abruptlyTruncated, true);
  assert.equal(hasAbruptEnding("研究仍需核验："), true);
  assert.equal(hasAbruptEnding("研究已经完整结束。"), false);
});
