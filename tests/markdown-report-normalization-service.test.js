const test = require("node:test");
const assert = require("node:assert/strict");
const {
  selectFinalReportBody,
  normalizeReportForStorage,
  normalizeReportForRepair,
  normalizeReferenceSection,
  normalizeMathBlocks,
  inspectMarkdownMath,
  looksAbruptlyTruncatedReport
} = require("../report/markdown-report-normalization-service.js");
const {
  MARKDOWN_REPORT_NORMALIZATION_CASES
} = require("../report/markdown-report-normalization-cases.js");

test("report normalizer selects the last final report body", () => {
  const report = [
    "# 摘要",
    "草稿版本。",
    "",
    "# 参考来源",
    "1. draft - https://example.com/draft",
    "",
    "# 摘要",
    "最终版本。",
    "",
    "# 参考来源",
    "1. final - https://example.com/final"
  ].join("\n");

  const selected = selectFinalReportBody(report);

  assert.match(selected, /最终版本/);
  assert.doesNotMatch(selected, /草稿版本/);
});

test("report normalizer keeps roadmap fixture formulas standalone", () => {
  for (const item of Object.values(MARKDOWN_REPORT_NORMALIZATION_CASES)) {
    const normalized = normalizeReportForStorage(item.markdown);
    assert.equal(inspectMarkdownMath(normalized).ok, true, item.title);
    assert.doesNotMatch(normalized, /正文。\$\$/);
    assert.doesNotMatch(normalized, /\\\]结束/);
  }
});

test("report normalizer splits concatenated references in reference sections", () => {
  const normalized = normalizeReferenceSection(MARKDOWN_REPORT_NORMALIZATION_CASES.star.markdown);

  assert.match(normalized, /# 参考来源\n1\. arXiv: https:\/\/arxiv\.org\/abs\/2203\.14465\n2\. GitHub: https:\/\/github\.com\/ezelikman\/STaR/);
});

test("repair normalizer does not discard earlier report segments", () => {
  const report = [
    "# 摘要",
    "第一段 $$J(\\theta)=r$$。",
    "",
    "# 摘要",
    "第二段。"
  ].join("\n");

  const repaired = normalizeReportForRepair(report);

  assert.match(repaired, /第一段/);
  assert.match(repaired, /第二段/);
  assert.match(normalizeMathBlocks(report), /\n\n\$\$J\(\\theta\)=r\$\$\n\n/);
});

test("math inspector reports leaked latex commands outside math spans", () => {
  const result = inspectMarkdownMath("正文误漏 \\theta 和行内公式 $r^{solve}_e$。");

  assert.equal(result.ok, false);
  assert.equal(result.issues[0].code, "latex_command_outside_math");
});

test("truncation inspector accepts a top-level pending reference appendix ending in a horizontal rule", () => {
  const report = [
    "# 摘要",
    "完整正文。",
    "",
    "# 待核验参考",
    "待核验资料。",
    "",
    "---"
  ].join("\n");

  assert.equal(looksAbruptlyTruncatedReport(report), false);
});

test("truncation inspector accepts a top-level reference appendix ending in a status label", () => {
  const report = [
    "# 摘要",
    "完整正文。",
    "",
    "# 参考来源",
    "1. 论文 PDF - https://example.com/paper.pdf",
    "",
    "引用数：暂未获取"
  ].join("\n");

  assert.equal(looksAbruptlyTruncatedReport(report), false);
});

test("truncation inspector still blocks genuinely unfinished prose", () => {
  const report = [
    "# 摘要",
    "完整正文。",
    "",
    "# 补充分析",
    "后续研究将"
  ].join("\n");

  assert.equal(looksAbruptlyTruncatedReport(report), true);
});
