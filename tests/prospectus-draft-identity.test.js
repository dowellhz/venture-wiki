"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildProspectusAnalysisDraft
} = require("../industry-prospectus/prospectus-analysis-report-builder.js");

test("prospectus retries use a stable draft id before the first result is persisted", () => {
  const input = {
    prospectus: { id: "prospectus_stable", companyName: "示例公司", data: {} },
    parsed: { metadata: { companyName: "示例公司", market: "HK" } },
    analysisMarkdown: "# 投资摘要\n\n报告正文。",
    now: () => "2026-08-02T00:00:00.000Z"
  };
  const first = buildProspectusAnalysisDraft({ ...input, id: (prefix) => `${prefix}_first` });
  const second = buildProspectusAnalysisDraft({ ...input, id: (prefix) => `${prefix}_second` });

  assert.equal(first.id, second.id);
  assert.match(first.id, /^draft_prospectus_[a-f0-9]{16}$/u);
});
