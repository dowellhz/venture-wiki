"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMeetingSumResearchPlanService,
  safePublicSeed,
  safeTechnologySeed
} = require("../meeting-sum/meeting-sum-research-plan-service.js");

test("meeting-sum research plan covers company and each PDF-mentioned technology", () => {
  const service = createMeetingSumResearchPlanService();
  const plan = service.buildPlan({
    identity: { canonicalName: "星河科技", confidence: 0.92, ambiguous: false },
    technologies: [
      {
        name: "XLM",
        technologyType: "inference_engine",
        comparisonTargets: ["MindIE", "SGLang"]
      },
      { name: "液冷散热" }
    ]
  });

  assert.ok(plan.companyQueries.some((item) => item.section === "funding"));
  assert.ok(plan.technologyQueries.some((item) => item.section === "technology:xlm:evidence"));
  assert.ok(plan.technologyQueries.some((item) => (
    item.section === "technology:xlm:industry"
    && item.query.includes("推理引擎 行业格局")
  )));
  assert.ok(plan.technologyQueries.some((item) => item.query.includes("MindIE SGLang")));
  assert.ok(plan.peerBusinessModelQueries.some((item) => (
    item.section === "business_model_peers:xlm"
    && item.query.includes("私有化部署")
  )));
  assert.ok(plan.technologyQueries.some((item) => item.query.includes("液冷散热")));
  assert.ok(plan.queries.length <= 24);
});

test("meeting-sum research plan resolves an ambiguous company instead of producing zero queries", () => {
  const service = createMeetingSumResearchPlanService();
  const plan = service.buildPlan({
    identity: { canonicalName: "星河", confidence: 0.45, ambiguous: true },
    technologies: [{ name: "私有技术" }]
  });

  assert.equal(plan.identityResolved, false);
  assert.deepEqual(plan.companyQueries, []);
  assert.ok(plan.identityQueries.some((item) => item.query.includes('"私有技术"')));
  assert.ok(plan.identityQueries.some((item) => item.query.includes("工商")));
  assert.ok(plan.technologyQueries.some((item) => (
    item.query.includes("私有技术")
    && !item.query.includes("星河")
  )));
  assert.ok(plan.queries.length > 0);
  assert.equal(plan.gaps[0].domain, "identity");
  assert.match(plan.gaps[0].reason, /已继续执行/);
});

test("meeting-sum research plan uses an explicit command company and requested focus", () => {
  const service = createMeetingSumResearchPlanService();
  const plan = service.buildPlan({
    identity: { confidence: 0, ambiguous: true },
    request: {
      requestedCompanyName: "无涯智远",
      focusTopics: ["核心技术", "融资历史"]
    }
  });

  assert.equal(plan.subject, "无涯智远");
  assert.ok(plan.queries.some((item) => item.query.includes("无涯智远")));
  assert.ok(plan.focusQueries.some((item) => item.query.includes("融资历史")));
});

test("meeting-sum search seeds reject contact and confidential numeric strings", () => {
  assert.equal(safePublicSeed("ceo@example.com"), "");
  assert.equal(safePublicSeed("收入 3000 万元"), "");
  assert.equal(safeTechnologySeed("contact +86 138 0000 0000"), "");
  assert.equal(safeTechnologySeed("光子计算"), "光子计算");
});
