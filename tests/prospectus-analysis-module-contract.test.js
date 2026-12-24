"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  describeProspectusModuleOutput,
  normalizeProspectusAnalysisModule
} = require("../industry-prospectus/prospectus-analysis-module-contract.js");

const definition = {
  key: "technology_market",
  label: "行业、产品技术与壁垒",
  sections: ["行业格局、竞争地位与市场空间", "技术、知识产权与可复制壁垒"],
  minChars: 40
};

test("structured module contract renders canonical sections in contract order", () => {
  const result = normalizeProspectusAnalysisModule({
    sections: [
      { sectionKey: "technology_moat", title: "随意标题", markdown: "# 技术、知识产权与可复制壁垒\n\n技术证据与边界。".repeat(3) },
      { sectionKey: "market_competition", markdown: "行业格局与竞争证据。".repeat(3) }
    ],
    evidencePageNumbers: [9, "3", 9, 0],
    warnings: ["尚无独立测评", "尚无独立测评"]
  }, definition);

  assert.equal(result.ok, true);
  assert.match(result.report, /^# 行业格局、竞争地位与市场空间/u);
  assert.ok(result.report.indexOf("# 行业格局") < result.report.indexOf("# 技术、知识产权"));
  assert.deepEqual(result.evidencePageNumbers, [3, 9]);
  assert.deepEqual(result.warnings, ["尚无独立测评"]);
  assert.equal((result.report.match(/^# 技术、知识产权与可复制壁垒$/gmu) || []).length, 1);
});

test("structured module contract rejects a missing expected section", () => {
  const result = normalizeProspectusAnalysisModule({
    sections: [{ sectionKey: "technology_moat", markdown: "技术正文".repeat(30) }]
  }, definition);

  assert.equal(result.ok, false);
  assert.match(result.error, /行业格局、竞争地位与市场空间/u);
  assert.equal(describeProspectusModuleOutput(definition).sections.length, 2);
});
