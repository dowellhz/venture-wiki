"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createCompanyResearchFieldCoverageService
} = require("../company/research/company-research-field-coverage-service.js");

test("field coverage prefers semantic assessment over weaker stored evidence", () => {
  const service = createCompanyResearchFieldCoverageService();
  const coverage = service.assessCoverage({
    material: {
      sections: { CEO: "Alice" },
      fieldEvidence: [{
        fieldLabel: "CEO",
        status: "single",
        sources: [{ url: "https://media.example.com/alice" }]
      }]
    },
    semanticCoverage: [{
      field: "CEO",
      status: "conflicted",
      reason: "官网与媒体的 CEO 姓名不一致",
      sourceCount: 2,
      evidenceUrls: [
        "https://acme.example.com/team",
        "https://media.example.com/alice"
      ]
    }]
  });

  const ceo = coverage.find((item) => item.field === "CEO");
  assert.equal(ceo.status, "conflicted");
  assert.equal(ceo.sourceCount, 2);
  assert.equal(ceo.evidenceUrls.length, 2);
});

test("field coverage treats verified evidence as sufficient and single evidence as weak", () => {
  const service = createCompanyResearchFieldCoverageService();
  const coverage = service.assessCoverage({
    material: {
      fieldEvidence: [{
        fieldLabel: "核心业务",
        status: "verified",
        sources: [{ url: "https://acme.example.com/product" }]
      }, {
        fieldLabel: "商业模式",
        status: "single",
        sources: [{ url: "https://media.example.com/business" }]
      }]
    }
  });

  assert.equal(coverage.find((item) => item.field === "核心业务").status, "sufficient");
  assert.equal(coverage.find((item) => item.field === "商业模式").status, "weak");
});

test("gap query scheduler skips sufficient fields and preserves intended fields", () => {
  const service = createCompanyResearchFieldCoverageService();
  const semanticCoverage = [
    { field: "公司简介", status: "sufficient" },
    { field: "公司定位", status: "sufficient" },
    { field: "投资领域", status: "sufficient" },
    { field: "CEO", status: "missing" },
    { field: "创始团队", status: "weak" }
  ];
  const coverage = service.assessCoverage({ semanticCoverage });
  const queries = service.buildGapQueries("Acme AI", coverage, { maxQueries: 3 });

  assert.equal(queries.some((item) => item.group === "profile"), false);
  const leadership = queries.find((item) => item.group === "leadership");
  assert.deepEqual(leadership.intendedFields, ["CEO", "创始团队"]);
  assert.match(leadership.query, /^Acme AI /);
});

test("domestic field coverage schedules one bounded query for moat and competition gaps", () => {
  const service = createCompanyResearchFieldCoverageService();
  const coverage = service.assessCoverage({
    semanticCoverage: [
      { field: "技术与产品壁垒", status: "weak" },
      { field: "竞争格局与差异化", status: "missing" }
    ]
  });
  const query = service.buildGapQueries("示例科技", coverage, { maxQueries: 8 })
    .find((item) => item.group === "moat_competition");

  assert.deepEqual(query.intendedFields, ["技术与产品壁垒", "竞争格局与差异化"]);
  assert.match(query.query, /技术原理/);
  assert.match(query.query, /客户案例/);
  assert.match(query.query, /替代方案/);
  assert.equal(query.methodology, "startupresearch_highlights");
  assert.equal(query.evidenceRoles.length, 3);
});
