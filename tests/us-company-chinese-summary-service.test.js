const assert = require("node:assert/strict");
const test = require("node:test");
const { buildChineseCandidateSummary } = require("../us-company/chinese-summary-service.js");

test("US Chinese candidate summary leaves missing Chinese positioning empty", () => {
  const summary = buildChineseCandidateSummary({
    nameEn: "Tripo AI",
    oneLinerEn: "Tripo AI Raises $150 Million in Series A3 Financing.",
    fundingAmount: "$150M",
    fundingRound: "Series A3"
  });

  assert.equal(summary.oneLinerZh, "");
  assert.equal(summary.descriptionZh, "");
  assert.match(summary.fundingSummaryZh, /\$150M/);
  assert.doesNotMatch(JSON.stringify(summary), /中文表述需由 AI 整理补全|近期出现在英文融资新闻/);
});

