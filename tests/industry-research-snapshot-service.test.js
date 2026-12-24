"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  createIndustryResearchSnapshotService,
  getIndustryResearchProfile
} = require("../financing-analysis/public.js");

test("industry research profile separates capital-flow and industry reports", () => {
  assert.equal(getIndustryResearchProfile({ reportKind: "weekly", variant: "compare" }).mode, "capital_flow");
  const ai = getIndustryResearchProfile({ reportKind: "monthly", variant: "ai" });
  assert.equal(ai.mode, "industry_research");
  assert.ok(ai.headings.includes("产业链、价值链与利润池"));
  assert.ok(ai.headings.includes("竞争格局与战略群组"));
});

test("industry research snapshot keeps exact and vague amounts separate", () => {
  const service = createIndustryResearchSnapshotService({
    normalizeAmount: (amount) => amount === "$10 million" ? 72_000_000 : amount.startsWith("数亿元") ? 200_000_000 : 0
  });
  const snapshot = service.buildSnapshot({
    reportKind: "weekly",
    variant: "ai",
    from: "2026-09-28",
    to: "2026-10-04",
    events: [{
      id: "event_exact",
      companyName: "Exact AI",
      region: "OVERSEAS",
      industry: "AI / Agent",
      financingRound: "Series A",
      financingAmount: "$10 million",
      investors: ["Investor A"],
      sourceUrls: ["https://example.com/exact"]
    }, {
      id: "event_vague",
      companyName: "Vague AI",
      region: "CN",
      industry: "",
      financingRound: "",
      financingAmount: "数亿元人民币",
      investors: [],
      sourceUrls: []
    }],
    financingGrowth: {
      period: "weekly",
      buckets: [{ key: "w1", eventCount: 1 }, { key: "w2", eventCount: 2, eventGrowthPercent: 100 }]
    },
    investmentThemes: {
      themes: [{
        id: "theme_agent",
        name: "Agent 价值向可靠执行迁移",
        eventIds: ["event_exact", "event_vague"],
        observation: "两家公司均强调可靠执行",
        interpretation: "企业采购开始关注结果",
        valueCapture: "按工作流结果收费",
        winnerArchetype: "深度集成且可审计的厂商",
        counterEvidence: ["客户仍停留在试点"],
        invalidationConditions: ["试点无法转付费"]
      }]
    }
  });

  assert.equal(snapshot.dataQuality.eventCount, 2);
  assert.equal(snapshot.dataQuality.exactAmountCount, 1);
  assert.equal(snapshot.dataQuality.vagueAmountCount, 1);
  assert.equal(snapshot.dataQuality.exactAmountCny, 72_000_000);
  assert.equal(snapshot.dataQuality.estimatedPointAmountCny, 200_000_000);
  assert.equal(snapshot.dataQuality.unclassifiedIndustryCount, 1);
  assert.equal(snapshot.historicalBaseline.available, true);
  assert.equal(snapshot.thesisTracker[0].status, "new");
});
