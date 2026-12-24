"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

test("china financing trend report helpers build clean summaries", async () => {
  const { buildSummary } = await import("../financing-trends/monthly-financing-report-io.mjs");

  const summary = buildSummary([
    "# 摘要",
    "**本期亮点**：[公司](https://example.com) 完成融资。",
    "# 其他"
  ].join("\n"));

  assert.equal(summary, "本期亮点： 完成融资。");
  assert.equal(buildSummary("fallback", { summaryBullets: ["显式摘要"] }), "显式摘要");
});

test("china financing trend report helpers link companies without touching existing links", async () => {
  const { linkReportCompanies } = await import("../financing-trends/monthly-financing-report-io.mjs");
  const store = {
    readCompanyEntryRefs: async () => [{ id: "entry_2", type: "公司", title: "存量公司" }]
  };

  const linked = await linkReportCompanies(
    "融资公司和存量公司完成融资，[融资公司](https://external.example) 已存在。",
    {
      allEvents: [{
        companyName: "融资公司",
        entryId: "entry_1"
      }]
    },
    store
  );

  assert.match(linked, /\[融资公司\]\(\/\?view=wiki&entry=entry_1&type=%E5%85%AC%E5%8F%B8\)和\[存量公司\]/);
  assert.match(linked, /\[融资公司\]\(https:\/\/external\.example\) 已存在/);
});

test("china financing trend report helpers use lightweight company refs instead of full state", async () => {
  const { linkReportCompanies } = await import("../scripts/china-financing-trend-report-helpers.mjs");
  let fullStateReads = 0;
  const store = {
    readCompanyEntryRefs: async () => [{ id: "entry_light", type: "公司", title: "轻量公司" }],
    readState: async () => {
      fullStateReads += 1;
      throw new Error("full state must not be read");
    }
  };

  const linked = await linkReportCompanies("轻量公司完成融资。", {}, store);

  assert.match(linked, /\[轻量公司\]\(\/\?view=wiki&entry=entry_light&type=%E5%85%AC%E5%8F%B8\)/);
  assert.equal(fullStateReads, 0);
});

test("china financing trend report helpers parse dual cli key forms", async () => {
  const { parseArgs } = await import("../financing-trends/monthly-financing-report-io.mjs");

  const args = parseArgs(["--run-research", "--output-dir=data/out", "--assistant-id=assistant_1"]);

  assert.equal(args.runResearch, true);
  assert.equal(args["run-research"], true);
  assert.equal(args.outputDir, "data/out");
  assert.equal(args["output-dir"], "data/out");
  assert.equal(args.assistantId, "assistant_1");
});
