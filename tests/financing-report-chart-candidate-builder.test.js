"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  buildFinancingReportChartCandidates
} = require("../financing-analysis/financing-report-chart-candidate-builder.js");

test("report chart candidates derive only from structured financing events", () => {
  const candidates = buildFinancingReportChartCandidates(sampleEvents(), { variant: "ai" });
  const byId = new Map(candidates.map((item) => [item.id, item]));

  assert.deepEqual(byId.get("region-event-count").categories, ["中国", "海外"]);
  assert.deepEqual(byId.get("region-event-count").series[0].values, [2, 2]);
  assert.deepEqual(byId.get("industry-event-count").categories, ["AI / Agent", "AI / 基础设施层", "AI / 具身智能"]);
  assert.deepEqual(byId.get("industry-event-count").series[0].values, [2, 1, 1]);
  assert.equal(byId.get("amount-disclosure-count").evidence.sampleSize, 4);
  assert.equal(candidates.every((item) => item.evidence.source === "structured_financing_events"), true);
});

test("report chart candidates skip charts that do not have a meaningful comparison", () => {
  const candidates = buildFinancingReportChartCandidates(sampleEvents().slice(0, 1), { variant: "ai" });
  assert.deepEqual(candidates, []);
});

test("healthcare subsector chart hides the repeated parent category without changing counts", () => {
  const candidates = buildFinancingReportChartCandidates([{
    companyName: "医疗公司 A",
    region: "CN",
    financingRound: "A轮",
    financingAmount: "未披露",
    topicClassification: {
      topic: "healthcare",
      included: true,
      subSector: "医疗健康 / 医疗器械"
    }
  }, {
    companyName: "医疗公司 B",
    region: "OVERSEAS",
    financingRound: "Seed",
    financingAmount: "$5 million",
    topicClassification: {
      topic: "healthcare",
      included: true,
      subSector: "医疗健康 / 创新药"
    }
  }], { variant: "healthcare" });
  const industry = candidates.find((item) => item.id === "industry-event-count");

  assert.deepEqual(industry.categories, ["创新药", "医疗器械"]);
  assert.deepEqual(industry.series[0].values, [1, 1]);
  assert.match(industry.takeaway, /^创新药以 1 起居首/);
});

function sampleEvents() {
  return [{
    companyName: "A",
    region: "CN",
    financingRound: "Seed",
    financingAmount: "1000万元人民币",
    topicClassification: { layer: "agent" }
  }, {
    companyName: "B",
    region: "CN",
    financingRound: "A轮",
    financingAmount: "未披露",
    topicClassification: { layer: "agent" }
  }, {
    companyName: "C",
    region: "OVERSEAS",
    financingRound: "Series B",
    financingAmount: "$10 million",
    topicClassification: { layer: "infrastructure" }
  }, {
    companyName: "D",
    region: "OVERSEAS",
    financingRound: "战略融资",
    financingAmount: "未披露",
    topicClassification: { layer: "embodied" }
  }];
}
