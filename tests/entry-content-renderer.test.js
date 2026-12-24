const assert = require("node:assert/strict");
const test = require("node:test");

const { create } = require("../frontend/entry-content-renderer.js");
const { createTestDom } = require("./helpers/dom.js");

function createRenderer(overrides = {}) {
  const dom = createTestDom("<main></main>");
  const sourceRows = [
    { source: { id: "src_1", title: "来源一" }, ref: { label: "引用一", sourceTitle: "来源一标题" } },
    { source: { id: "src_2", title: "来源二" }, ref: { label: "引用二" } }
  ];
  const entrySharedModel = {
    normalizeResearchReportBody: (_entry, body) => String(body || "").replace(/^# 摘要\n/, ""),
    isMarkdownReportEntry: (entry) => ["行业", "速递"].includes(entry?.type) && (entry?.renderMode === "markdown" || entry?.renderMode == null || entry?.renderMode === ""),
    isAutoLinkedStockCode: (label, href) => String(label) === "600000.SH" && String(href) === "600000.SH"
  };
  return create({
    documentRef: dom.window.document,
    nodeFilter: dom.window.NodeFilter,
    entrySharedModel,
    getEntrySourceRows: () => sourceRows,
    dedupeEntrySourceRows: (_entry, rows) => rows,
    sourceReferenceCode: (_entry, source) => source.id === "src_1" ? "S1" : "S2",
    sourceRowAnchor: (code) => `source-${code}`,
    formatIntroParagraphs: (value) => `<p>${value}</p>`,
    formatRichText: (value) => `<p>${value}</p>`,
    formatMarkdownDocument: (value) => `<p>${value}</p>`,
    ...overrides
  });
}

test("entry content renderer strips display source markers", () => {
  const renderer = createRenderer();

  assert.equal(renderer.stripDisplaySourceMarkers("公司介绍 [S1] [R2] ，后续"), "公司介绍，后续");
});

test("entry content renderer links markdown report citations in text nodes only", () => {
  const renderer = createRenderer();
  const html = renderer.linkMarkdownReportCitations(
    '<p>结论来自[1]和[2]</p><p><code>[1]</code><a href="#x">[2]</a></p>',
    { id: "entry_1" }
  );

  assert.match(html, /href="#source-S1"/);
  assert.match(html, /href="#source-S2"/);
  assert.match(html, /aria-label="跳转到引用来源 S1"/);
  assert.match(html, /<code>\[1]<\/code>/);
  assert.match(html, /<a href="#x">\[2]<\/a>/);
});

test("entry content renderer removes auto-linked stock code anchors", () => {
  const renderer = createRenderer();

  assert.equal(
    renderer.unlinkStockCodeAnchors('<p><a href="600000.SH">600000.SH</a><a href="https://example.com">报告</a></p>'),
    '<p>600000.SH<a href="https://example.com">报告</a></p>'
  );
});

test("entry content renderer renders markdown and company bodies", () => {
  const renderer = createRenderer({
    formatMarkdownDocument: (value) => `<article>${value} [1]</article>`
  });

  const reportHtml = renderer.renderEntryMainBody({
    id: "entry_1",
    type: "行业",
    renderMode: "markdown",
    companyIntro: "# 摘要\n正文"
  });
  const legacyWeeklyHtml = renderer.renderEntryMainBody({
    id: "entry_3",
    type: "速递",
    companyIntro: "# 摘要\n正文 [1]"
  });
  const companyHtml = renderer.renderEntryMainBody({ id: "entry_2", type: "公司", companyIntro: "公司正文 [S1]" });

  assert.match(reportHtml, /wiki-markdown-body research-report-markdown/);
  assert.match(reportHtml, /href="#source-S1"/);
  assert.match(legacyWeeklyHtml, /wiki-markdown-body research-report-markdown/);
  assert.match(legacyWeeklyHtml, /href="#source-S1"/);
  assert.match(companyHtml, /<div class="wiki-lead"><p>公司正文<\/p><\/div>/);
});

test("entry content renderer places financing growth charts before markdown report body", () => {
  const renderer = createRenderer({
    formatFinancingGrowthCharts: (growth) => growth ? '<figure data-growth-chart="1"></figure>' : ""
  });
  const html = renderer.renderEntryMainBody({
    id: "entry_growth",
    type: "速递",
    renderMode: "markdown",
    companyIntro: "# 摘要\n正文",
    financingGrowth: { charts: [{}] }
  });

  assert.ok(html.indexOf("data-growth-chart") < html.indexOf("正文"));
});

test("entry content renderer shows structured paper interpretation evidence summary", () => {
  const renderer = createRenderer();
  const html = renderer.renderEntryMainBody({
    id: "entry_paper",
    type: "行业",
    renderMode: "markdown",
    researchTemplate: "paper_analysis",
    companyIntro: "# 30秒结论\n正文",
    data: {
      contentType: "paper_analysis",
      interpretation: {
        paperType: "形式化/理论",
        claims: [{ conclusion: "可恢复" }, { conclusion: "依赖有序" }],
        evidenceTypes: ["形式化证明", "实现说明", "<不可信标签>"]
      }
    }
  });

  assert.match(html, /论文解读证据概览/);
  assert.match(html, /形式化\/理论/);
  assert.match(html, /2 条/);
  assert.match(html, /形式化证明/);
  assert.match(html, /&lt;不可信标签&gt;/);
  assert.ok(html.indexOf("paper-interpretation-summary") < html.indexOf("正文"));
});
