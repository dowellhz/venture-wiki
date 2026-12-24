"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("report completeness options parse explicit entries and thresholds", async () => {
  const { readOptions } = await import("../scripts/smoke-report-completeness.mjs");

  const options = readOptions([
    "--entries", "industry_1,brief_1",
    "--types", "行业",
    "--limit", "2",
    "--min-markdown-bytes", "1200",
    "--min-byte-ratio", "0.8"
  ], {});

  assert.deepEqual(options.entryIds, ["industry_1", "brief_1"]);
  assert.deepEqual(options.types, ["行业"]);
  assert.equal(options.limitPerType, 2);
  assert.equal(options.minMarkdownBytes, 1200);
  assert.equal(options.minByteRatio, 0.8);
  assert.equal(options.timeoutMs, 60000);
});

test("report completeness flags preview-only markdown and byte regressions", async () => {
  const { evaluateReportApiCompleteness } = await import("../scripts/smoke-report-completeness.mjs");
  const markdown = "# 摘要\n\n这是一段预览正文。";
  const result = evaluateReportApiCompleteness({
    type: "行业",
    renderMode: "markdown",
    companyIntroPreview: "这是一段预览正文。",
    companyIntroBytes: 4000
  }, markdown, {
    minMarkdownBytes: 20,
    minHeadings: 1,
    minParagraphs: 1,
    minByteRatio: 0.9
  });

  assert.equal(result.ok, false);
  assert.ok(result.failures.some((failure) => /preview only/.test(failure)));
  assert.ok(result.failures.some((failure) => /below stored body bytes/.test(failure)));
});

test("report completeness accepts sufficiently structured markdown", async () => {
  const { evaluateReportApiCompleteness, selectTailNeedle } = await import("../scripts/smoke-report-completeness.mjs");
  const markdown = [
    "# 摘要",
    "",
    "行业报告摘要正文，覆盖核心判断和关键数据。",
    "",
    "## 趋势",
    "",
    "趋势正文包含完整分析和可验证结论。",
    "",
    "## 参考来源",
    "",
    "尾部结论用于确认页面渲染没有只展示前半部分。"
  ].join("\n");
  const result = evaluateReportApiCompleteness({
    type: "速递",
    renderMode: "markdown",
    companyIntroBytes: Buffer.byteLength(markdown, "utf8")
  }, markdown, {
    minMarkdownBytes: 60,
    minHeadings: 2,
    minParagraphs: 3,
    minByteRatio: 0.9
  });

  assert.equal(result.ok, true);
  assert.equal(selectTailNeedle(markdown), "尾部结论用于确认页面渲染没有只展示前半部分。");
});

test("report completeness picks directory report candidates for detail inspection", async () => {
  const { pickReportCandidates } = await import("../scripts/smoke-report-completeness.mjs");
  const requested = [];
  const context = {
    request: {
      get: async (route) => {
        requested.push(route);
        return {
          ok: () => true,
          json: async () => ({
            ok: true,
            page: {
              entries: [
                { id: "entry_report", type: route.includes("type=%E9%80%9F%E9%80%92") ? "速递" : "行业", title: "报告", renderMode: "markdown" },
                { id: "entry_plain", type: "行业", title: "普通", renderMode: "" }
              ]
            }
          })
        };
      }
    }
  };

  const candidates = await pickReportCandidates(context, { types: ["行业"], limitPerType: 2 });

  assert.equal(requested.length, 1);
  assert.deepEqual(candidates.map((item) => item.id), ["entry_report", "entry_plain"]);
});
