const { assertTextFragment } = require("./helpers/text-assertions.js");
const test = require("node:test");
const assert = require("node:assert/strict");
const {
  appendIndustryReferenceSectionFromSources,
  normalizeIndustryReport,
  normalizeIndustryResearchSources,
  normalizeMarkdownMathBlocks,
  normalizeReferenceSectionLineBreaks,
  inspectIndustryReportQuality,
  extractUrlsFromText
} = require("../report/industry-research-service.js");

function structuredIndustryReport({ referenceSection = "", bodyUrl = "" } = {}) {
  return [
    "# 摘要",
    bodyUrl ? `摘要正文，参见 ${bodyUrl}。` : "摘要正文。",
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
    referenceSection,
    "扩展正文。".repeat(240)
  ].filter(Boolean).join("\n\n");
}

test("industry reports can repair missing reference section from structured sources", () => {
  const report = structuredIndustryReport();

  assert.equal(inspectIndustryReportQuality(report).reason, "缺少参考来源章节");

  const repaired = appendIndustryReferenceSectionFromSources(report, [{
    title: "行业报告",
    url: "https://example.com/report",
    snippet: "市场规模与竞争格局。"
  }]);

  assert.match(repaired, /# 参考来源/);
  assertTextFragment(repaired, "https://example.com/report");
  assert.equal(inspectIndustryReportQuality(repaired).ok, true);
});

test("industry reports repair references from body urls when structured sources are empty", () => {
  const report = structuredIndustryReport({ bodyUrl: "https://example.com/body-report" });
  const repaired = appendIndustryReferenceSectionFromSources(report, []);

  assert.match(repaired, /# 参考来源/);
  assertTextFragment(repaired, "https://example.com/body-report");
  assert.equal(inspectIndustryReportQuality(repaired).ok, true);
});

test("industry reports move no-url sources to pending references", () => {
  const report = structuredIndustryReport();
  const repaired = appendIndustryReferenceSectionFromSources(report, [{
    title: "Wohlers Report 2025",
    snippet: "增材制造市场数据。"
  }]);

  assert.doesNotMatch(repaired, /# 参考来源/);
  assert.match(repaired, /# 待核验参考/);
  assert.match(repaired, /Wohlers Report 2025/);
  assert.equal(inspectIndustryReportQuality(repaired).ok, true);
});

test("industry report quality rejects formal references without url", () => {
  const quality = inspectIndustryReportQuality(structuredIndustryReport({
    referenceSection: ["# 参考来源", "Wohlers Report 2025"].join("\n\n")
  }));
  assert.equal(quality.ok, false);
  assert.equal(quality.reason, "正式参考来源缺少 URL");
});

test("industry report quality reads urls under nested reference headings", () => {
  const quality = inspectIndustryReportQuality(structuredIndustryReport({
    referenceSection: [
      "# 参考来源",
      "### 主要来源",
      "[1] arXiv 预印本：https://arxiv.org/abs/2606.19348v1",
      "### 待核验参考",
      "- 第三方评测暂未获取"
    ].join("\n\n")
  }));

  assert.equal(quality.ok, true);
});

test("industry report quality does not treat trailing pending reference bullets as truncation", () => {
  const quality = inspectIndustryReportQuality(structuredIndustryReport({
    referenceSection: [
      "# 参考来源",
      "### 主要来源",
      "[1] arXiv 预印本：https://arxiv.org/abs/2606.19348v1",
      "### 待核验参考",
      "- 第三方独立评测结果",
      "- 训练数据来源具体构成"
    ].join("\n\n")
  }));

  assert.equal(quality.ok, true);
});

test("industry report quality accepts a top-level pending reference appendix ending in a horizontal rule", () => {
  const report = [
    structuredIndustryReport(),
    "# 待核验参考",
    "- 第三方独立评测结果待补充",
    "---"
  ].join("\n\n");

  assert.equal(inspectIndustryReportQuality(report).ok, true);
});

test("industry reports add structured urls to existing formal references", () => {
  const report = structuredIndustryReport({
    referenceSection: ["# 参考来源", "Wohlers Report 2025"].join("\n\n")
  });
  const repaired = appendIndustryReferenceSectionFromSources(report, [{
    title: "Wohlers Associates",
    url: "https://wohlersassociates.com/report-2025"
  }]);

  assert.match(repaired, /# 参考来源/);
  assertTextFragment(repaired, "https://wohlersassociates.com/report-2025");
  assert.equal(inspectIndustryReportQuality(repaired).ok, true);
});

test("industry reports normalize bracketed reference markers to markdown lists", () => {
  const report = [
    "# 摘要",
    "摘要正文。",
    "",
    "# 参考来源",
    "[1] arXiv 预印本页面: https://export.arxiv.org/abs/2203.14465",
    "[2] NeurIPS 论文: https://proceedings.neurips.cc/paper.pdf"
  ].join("\n");
  const normalized = normalizeIndustryReport("STaR", report);

  assert.match(normalized, /\n1\. arXiv 预印本页面: https:\/\/export\.arxiv\.org\/abs\/2203\.14465\n/);
  assert.match(normalized, /\n2\. NeurIPS 论文: https:\/\/proceedings\.neurips\.cc\/paper\.pdf/);
  assert.doesNotMatch(normalized, /\n\[1\] arXiv/);
});

test("industry reports split concatenated reference items inside source sections only", () => {
  const report = [
    "# 摘要",
    "正文里保留 [1] 普通说明 [2] 普通说明。",
    "",
    "# 参考来源",
    "[1] arXiv: https://arxiv.org/abs/2203.14465 [2] GitHub: https://github.com/ezelikman/STaR",
    "",
    "# 结论",
    "结论正文。"
  ].join("\n");
  const normalized = normalizeReferenceSectionLineBreaks(report);

  assert.match(normalized, /正文里保留 \[1\] 普通说明 \[2\] 普通说明。/);
  assert.match(normalized, /# 参考来源\n1\. arXiv: https:\/\/arxiv\.org\/abs\/2203\.14465\n2\. GitHub: https:\/\/github\.com\/ezelikman\/STaR/);
  assert.doesNotMatch(normalized, /2203\.14465 \[2\]/);
});

test("industry reports normalize display math blocks into standalone paragraphs", () => {
  const normalized = normalizeMarkdownMathBlocks([
    "正文介绍。$$J(\\theta) := \\max_\\theta \\mathbb{E}[r]$$后续说明。",
    "行内公式 $r^{solve}_e(y, y^*)$ 保持行内。",
    "另一个块公式\\[r^{propose}_e(\\tau, \\pi_\\theta) = 1 - \\bar{r}^{solve}\\]结束。"
  ].join("\n"));

  assert.match(normalized, /正文介绍。\n\n\$\$J\(\\theta\) := \\max_\\theta \\mathbb\{E}\[r]\$\$\n\n后续说明。/);
  assert.match(normalized, /行内公式 \$r\^\{solve}_e\(y, y\^\*\)\$ 保持行内。/);
  assert.match(normalized, /另一个块公式\n\n\\\[r\^\{propose}_e\(\\tau, \\pi_\\theta\) = 1 - \\bar\{r}\^\{solve}\\\]\n\n结束。/);
});

test("industry reports downgrade no-url formal references to pending references", () => {
  const report = structuredIndustryReport({
    referenceSection: ["# 参考来源", "Wohlers Report 2025"].join("\n\n")
  });
  const repaired = appendIndustryReferenceSectionFromSources(report, []);

  assert.doesNotMatch(repaired, /# 参考来源/);
  assert.match(repaired, /# 待核验参考/);
  assert.equal(inspectIndustryReportQuality(repaired).ok, true);
});

test("industry research sources keep only structured sources, not report urls", () => {
  const pages = normalizeIndustryResearchSources([
    {
      title: "研究报告",
      url: "https://example.com/report?utm_source=newsletter#section",
      snippet: "报告摘要"
    }
  ], [
    "# 参考来源",
    "- https://example.com/report",
    "- https://example.com/market).",
    "- https://example.com/market?utm_campaign=test"
  ].join("\n"));

  assert.equal(pages.length, 1);
  assert.equal(pages[0].title, "研究报告");
  assert.equal(pages[0].url, "https://example.com/report?utm_source=newsletter#section");
  assert.equal(pages[0].searchSummary, "报告摘要");
});

test("extractUrlsFromText strips markdown trailing punctuation", () => {
  assert.deepEqual(extractUrlsFromText("见：https://example.com/a). 和 https://example.com/b，"), [
    "https://example.com/a",
    "https://example.com/b"
  ]);
});
