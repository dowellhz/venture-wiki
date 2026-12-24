"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  PROSPECTUS_RESEARCH_COVERAGE,
  buildProspectusCoverageQueries,
  ensureProspectusResearchCoverage
} = require("../industry-prospectus/prospectus-research-coverage-service.js");

test("prospectus research coverage assigns one bounded search to every report evidence domain", () => {
  const queries = buildProspectusCoverageQueries("爱德泰科技");

  assert.equal(queries.length, 14);
  assert.equal(new Set(queries.map((item) => item.coverageKey)).size, 14);
  assert.deepEqual(
    new Set(queries.map((item) => item.coverageKey)),
    new Set(PROSPECTUS_RESEARCH_COVERAGE.map((item) => item.key))
  );
  assert.equal(queries.every((item) => item.query.includes("爱德泰科技")), true);
  assert.equal(queries.filter((item) => item.sourceScope === "industry").length, 2);
});

test("prospectus research coverage keeps a planned query in its matching report domain", () => {
  const queries = ensureProspectusResearchCoverage([{
    id: "model_risk_query",
    lane: "诉讼与合规",
    section: "诉讼与合规",
    artifactType: "web_source",
    query: "爱德泰科技 行政处罚",
    rationale: "核验合规风险"
  }], "爱德泰科技");
  const risk = queries.find((item) => item.coverageKey === "risk_governance");

  assert.equal(queries.length, 14);
  assert.equal(risk.id, "model_risk_query");
  assert.equal(risk.query, "爱德泰科技 行政处罚");
  assert.equal(risk.sourceScope, "entity");
});

test("prospectus research coverage does not let an entity lane bypass issuer matching", () => {
  const queries = ensureProspectusResearchCoverage([{
    id: "model_product_query",
    coverageKey: "product_business",
    lane: "product",
    section: "产品与商业模式",
    artifactType: "customer_case",
    sourceScope: "industry",
    query: "来福谐波 客户案例",
    rationale: "补充客户案例"
  }], "来福谐波");
  const product = queries.find((item) => item.coverageKey === "product_business");

  assert.equal(product.id, "model_product_query");
  assert.equal(product.sourceScope, "entity");
});
