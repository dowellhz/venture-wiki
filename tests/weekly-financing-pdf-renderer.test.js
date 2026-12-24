"use strict";
const { assertTextFragment } = require("./helpers/text-assertions.js");

const assert = require("node:assert/strict");
const test = require("node:test");

const { renderWeeklyDigestPdf } = require("../weekly-financing/weekly-financing-pdf-renderer.js");
const {
  extractPdfTextWithPdfParse
} = require("../ingest/material/pdf-text-extraction-service.js");

test("weekly financing pdf footer does not append a blank page", async () => {
  const buffer = await renderWeeklyDigestPdf({
    digest: { title: "Test" },
    markdown: "# Test\n\n- one"
  });

  assert.equal(countPdfPages(buffer), 1);
});

test("weekly financing pdf page numbers do not double page count", async () => {
  const markdown = [
    "# Test",
    ...Array.from({ length: 350 }, (_, index) => `- line ${index + 1} test content test content test content test content`)
  ].join("\n");
  const buffer = await renderWeeklyDigestPdf({ digest: { title: "Test" }, markdown });
  const pageCount = countPdfPages(buffer);

  assert.ok(pageCount >= 9 && pageCount <= 11, `expected a single 9-11 page render, got ${pageCount}`);
});

test("weekly financing PDF preserves v2 conclusions, counter-evidence and sources", async () => {
  const markdown = [
    "# 本周核心行业判断",
    "推理成本下降正在把竞争重心从模型能力转向工作流分发。",
    "# 行业机会地图",
    "推理基础设施和可观测性是优先验证方向。",
    "# 反向证据与证伪指标",
    "若生产调用量没有增长，则上述判断被削弱。",
    "# 事件与来源附录",
    "[1] 示例来源 https://example.com/source"
  ].join("\n\n");
  const buffer = await renderWeeklyDigestPdf({
    digest: {
      title: "AI 行业投融资周报",
      window: { from: "2026-09-28", to: "2026-10-04" }
    },
    markdown
  });
  const extracted = await extractPdfTextWithPdfParse(buffer, { preservePages: true });

  assert.equal(extracted.ok, true);
  assert.match(extracted.markdown, /推理成本下降正在把竞争重心/);
  assert.match(extracted.markdown, /推理基础设施和可观测性/);
  assert.match(extracted.markdown, /若生产调用量没有增长/);
  assert.match(extracted.markdown, /示例来源/);
  assertTextFragment(extracted.markdown, "example.com");
});

function countPdfPages(buffer) {
  return (buffer.toString("latin1").match(/\/Type\s*\/Page\b/g) || []).length;
}
