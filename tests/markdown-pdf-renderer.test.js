"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  renderMarkdownPdf,
  __private
} = require("../report/markdown-pdf-renderer.js");
const {
  shouldRenderWeeklyFinancingPdfTitle
} = require("../report/weekly-financing-pdf-title-renderer.js");
const {
  extractPdfTextWithPdfParse
} = require("../ingest/material/pdf-text-extraction-service.js");

test("markdown PDF parser recognizes deep headings tables quotes and code fences", () => {
  const blocks = __private.parseMarkdownDocument([
    "#### 技术成熟度",
    "",
    "| 维度 | 结论 |",
    "| --- | --- |",
    "| 技术 | **成熟** |",
    "",
    "> 待核验说明",
    "",
    "```text",
    "芯片 -> 推理引擎 -> 应用",
    "```"
  ].join("\n"));
  assert.deepEqual(blocks.map((block) => block.type), [
    "heading", "table", "quote", "blank", "code"
  ]);
  assert.equal(blocks[0].level, 4);
  assert.deepEqual(blocks[1].rows[1], ["技术", "成熟"]);
  assert.equal(blocks.at(-1).text, "芯片 -> 推理引擎 -> 应用");
});

test("markdown PDF parser recognizes explicit page breaks and hanging references", () => {
  const blocks = __private.parseMarkdownDocument([
    "# 一页摘要",
    "",
    "<!-- pagebreak -->",
    "",
    "# 研究正文",
    "",
    "[1] xLLM Technical Report https://arxiv.org/abs/2510.14686"
  ].join("\n"));
  assert.deepEqual(blocks.map((block) => block.type), [
    "heading", "blank", "pagebreak", "blank", "heading", "blank", "reference"
  ]);
  assert.equal(blocks.at(-1).marker, "[1]");
});

test("markdown PDF cleaner replaces unsupported status emoji", () => {
  const value = __private.cleanInlineMarkdown("✅ 已确认 ⚠️ 待核实 🔶 推断 ❌ 未确认 🐻Bear 🐂Bull\u0000");
  assert.equal(value, "已确认 已确认 待核实 待核实 合理推断 推断 未确认 未确认 Bear Bull");
});

test("markdown PDF cleaner hides internal routes and shortens external markdown links", () => {
  assert.equal(
    __private.cleanInlineMarkdown("[流澜数智](/?view=wiki&entry=entry_1&type=公司)"),
    "流澜数智"
  );
  assert.equal(
    __private.cleanInlineMarkdown("[公司公告](https://www.example.com/reports/long-path)"),
    "公司公告 (example.com)"
  );
});

test("markdown PDF parser normalizes malformed closing br tags", () => {
  const blocks = __private.parseMarkdownDocument("第一段。</br>\n</br>\n第二段。");
  assert.equal(blocks.some((block) => /<\/?br/i.test(block.text || "")), false);
  assert.match(blocks.map((block) => block.text || "").join("\n"), /第一段。[\s\S]*第二段。/);
});

test("markdown PDF renderer preserves leading bold labels for styled list items", () => {
  assert.deepEqual(__private.splitLeadingStrongText("**BP 表述：** 公司产品处于早期阶段。"), {
    strong: "BP 表述：",
    rest: "公司产品处于早期阶段。"
  });
  assert.equal(__private.splitLeadingStrongText("普通列表项"), null);
});

test("markdown PDF references display a readable title and domain instead of the full URL", () => {
  assert.deepEqual(
    __private.referenceDisplay("公司公告 - https://www.hkexnews.hk/report/long-file-name.pdf"),
    {
      label: "公司公告 · hkexnews.hk",
      url: "https://www.hkexnews.hk/report/long-file-name.pdf"
    }
  );
});

test("markdown PDF heading sizes preserve a visible hierarchy above body text", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 5, 6].map((level) => __private.headingFontSize(level)),
    [22, 15, 12.5, 11.5, 10.5, 10.5]
  );
});

test("weekly financing PDF only adds a title block when markdown does not already start with it", () => {
  assert.equal(
    shouldRenderWeeklyFinancingPdfTitle({ title: "中国速递｜2026-08-23" }, "# 摘要\n正文"),
    true
  );
  assert.equal(
    shouldRenderWeeklyFinancingPdfTitle({ title: "中国速递｜2026-08-23" }, "# 中国速递｜2026-08-23\n正文"),
    false
  );
});

test("markdown PDF renderer produces a valid PDF for tables and deep headings", async () => {
  const buffer = await renderMarkdownPdf({
    document: { title: "行业研究" },
    markdown: [
      "# 行业研究",
      "这是使用正文字体渲染的行业研究摘要。",
      "#### 技术成熟度",
      "| 维度 | 结论 |",
      "| --- | --- |",
      "| 技术 | 成熟 |"
    ].join("\n")
  });
  assert.equal(buffer.subarray(0, 4).toString(), "%PDF");
  assert.ok(buffer.length > 1000);
  const pdfSource = buffer.toString("latin1");
  assert.match(pdfSource, /SourceHanSansSC-(?:Regular|Bold)/);
  assert.match(pdfSource, /SourceHanSerifSC-Regular/);
});

test("weekly financing PDF renders its document title without leaking internal routes", async () => {
  const buffer = await renderMarkdownPdf({
    document: {
      title: "中国速递｜2026-08-23",
      window: { from: "2026-08-17", to: "2026-08-23" }
    },
    markdown: [
      "# 摘要",
      "[流澜数智](/?view=wiki&entry=entry_1&type=公司)完成融资。</br>",
      "本周资金集中在半导体材料、具身智能数据采集与垂直行业人工智能等方向。",
      "报告继续观察融资规模、投资机构和产业阶段变化，并保留待核验信息。"
    ].join("\n\n"),
    profile: "weeklyFinancing"
  });
  const extracted = await extractPdfTextWithPdfParse(buffer, { preservePages: true });

  assert.equal(extracted.ok, true);
  assert.match(extracted.markdown, /中国速递｜2026-08-23/);
  assert.match(extracted.markdown, /统计周期 2026-08-17 至 2026-08-23/);
  assert.match(extracted.markdown, /流澜数智完成融资/);
  assert.doesNotMatch(extracted.markdown, /view=wiki|<\/?br/i);
});

test("markdown PDF renderer draws persisted financing growth charts", async () => {
  const buffer = await renderMarkdownPdf({
    document: {
      title: "融资月报",
      financingGrowth: {
        charts: [{
          kind: "line",
          title: "最近三个月融资事件数走势",
          takeaway: "融资事件数较上一期增长 50%",
          unit: "起",
          categories: ["26-05", "26-06", "26-07"],
          series: [{ name: "融资事件数", values: [2, 4, 6] }]
        }]
      }
    },
    markdown: "# 摘要\n正文"
  });
  const extracted = await extractPdfTextWithPdfParse(buffer, { preservePages: true });

  assert.equal(extracted.ok, true);
  assert.match(extracted.markdown, /最近三个月融资事件数走势/);
  assert.match(extracted.markdown, /融资事件数较上一期增长 50%/);
});

test("markdown PDF renderer draws AI-selected report charts as vector content", async () => {
  const buffer = await renderMarkdownPdf({
    document: {
      title: "AI 融资周报",
      reportCharts: {
        charts: [{
          kind: "bar",
          title: "AI 技术与产品层融资事件分布",
          takeaway: "AI Agent 以 7 起居首。",
          unit: "起",
          categories: ["AI Agent", "基础设施"],
          series: [{ name: "融资事件数", values: [7, 4] }]
        }]
      }
    },
    markdown: "# 摘要\n正文"
  });
  const extracted = await extractPdfTextWithPdfParse(buffer, { preservePages: true });

  assert.equal(extracted.ok, true);
  assert.match(extracted.markdown, /AI 技术与产品层融资事件分布/);
  assert.match(extracted.markdown, /确定性统计生成/);
});

test("markdown PDF renderer has no seventeen-page cap", async () => {
  const buffer = await renderMarkdownPdf({
    document: { title: "长报告分页检查" },
    markdown: [
      "# 长报告分页检查",
      ...Array.from({ length: 1000 }, (_, index) => `- 第 ${index + 1} 条完整分页内容。`)
    ].join("\n")
  });
  const pageCount = (buffer.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length;
  assert.ok(pageCount > 17, `expected more than 17 pages, got ${pageCount}`);
});

test("markdown PDF renderer preserves long list items across page boundaries", async () => {
  const paragraphs = Array.from(
    { length: 90 },
    (_, index) => `第${index + 1}段跨页内容用于验证长条目不会被截断。`
  );
  const finalMarker = "LONG_LIST_FINAL_MARKER";
  const buffer = await renderMarkdownPdf({
    document: { title: "长条目跨页检查" },
    markdown: [
      "# 长条目跨页检查",
      `- ${paragraphs.join("")}${finalMarker}`,
      "<!-- pagebreak -->",
      "## 下一节",
      "- 下一节内容仍然存在。"
    ].join("\n")
  });

  const extracted = await extractPdfTextWithPdfParse(buffer, { preservePages: true });
  assert.equal(extracted.ok, true);
  assert.ok(extracted.pageCount >= 3, `expected long item to span pages, got ${extracted.pageCount}`);
  assert.match(extracted.markdown, new RegExp(finalMarker));
  assert.match(extracted.markdown, /下一节内容仍然存在/);
  const finalMarkerPage = extracted.pages.find((page) => page.text.includes(finalMarker))?.page;
  const nextSectionPage = extracted.pages.find((page) => page.text.includes("下一节内容仍然存在"))?.page;
  assert.ok(finalMarkerPage < nextSectionPage, "long item must finish before the explicit page break");
  assert.equal(
    extracted.pages.some((page) => !String(page.text || "").trim()),
    false,
    "long list pagination must not create blank pages"
  );
});
