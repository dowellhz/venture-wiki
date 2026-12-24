const assert = require("node:assert/strict");
const test = require("node:test");
const { createCompanyResearchPlanService } = require("../company/research/company-research-plan-service.js");

test("company research plan builds 16-field structured coverage and gap queries", () => {
  const service = createCompanyResearchPlanService({ maxQueries: 6 });
  const plan = service.buildResearchPlan({
    companyName: "蓝海智能",
    material: {
      text: "蓝海智能官网介绍其产品和业务，客户覆盖医院。",
      sections: { 核心业务: "为医院提供智能软件。" },
      fieldEvidence: [{
        fieldLabel: "核心业务",
        status: "verified",
        sources: [{ url: "https://example.com/product" }]
      }]
    }
  });

  const business = plan.coverage.find((item) => item.field === "核心业务");
  const financing = plan.coverage.find((item) => item.field === "融资历史");

  assert.equal(plan.engine, "company_deep_research");
  assert.equal(plan.version, 2);
  assert.equal(plan.companyName, "蓝海智能");
  assert.equal(plan.coverage.length, 16);
  assert.equal(business.status, "sufficient");
  assert.equal(financing.status, "missing");
  assert.ok(plan.queries.some((item) => (
    item.intendedFields.includes("融资历史")
    && item.query.includes("蓝海智能")
  )));
  assert.equal(plan.queries.length <= 6, true);
  assert.equal(plan.sourceStrategy, "public-first");
  assert.equal(plan.methodology.id, "startupresearch_highlights");
  assert.equal(plan.methodology.referenceName, "StartupResearch");
});

test("company research plan does not treat keyword hits as sufficient evidence", () => {
  const service = createCompanyResearchPlanService();
  const plan = service.buildResearchPlan({
    companyName: "蓝海智能",
    material: {
      text: "CEO 创始人 融资 产品 业务 商业模式 风险".repeat(30)
    }
  });

  assert.equal(plan.sourceStrategy, "upload-first");
  assert.equal(plan.coverage.every((item) => item.status === "missing"), true);
  assert.equal(plan.coverageSummary.sufficient, 0);
  assert.ok(plan.queries.length > 0);
});

test("company research plan marks structured values without evidence as weak", () => {
  const service = createCompanyResearchPlanService();
  const plan = service.buildResearchPlan({
    companyName: "蓝海智能",
    material: {
      sections: { 融资历史: "2025 年完成 A 轮融资。" }
    }
  });
  const financing = plan.coverage.find((item) => item.field === "融资历史");

  assert.equal(financing.status, "weak");
  assert.match(financing.reason, /缺少可核验字段证据/);
  assert.ok(plan.queries.some((item) => item.intendedFields.includes("融资历史")));
});

test("company research plan merges supplemental semantic coverage", () => {
  const service = createCompanyResearchPlanService({ maxQueries: 8 });
  const base = service.buildResearchPlan({ companyName: "蓝海智能", material: { text: "" } });
  const merged = service.mergeResearchPlans(base, {
    coverage: [{
      field: "融资历史",
      status: "sufficient",
      reason: "已有官方融资公告",
      sourceCount: 1,
      evidenceUrls: ["https://example.com/funding"]
    }],
    queries: [{
      section: "CEO",
      intendedFields: ["CEO"],
      query: "蓝海智能 CEO"
    }]
  });

  assert.equal(merged.supplemental.queries.length, 1);
  assert.equal(
    merged.coverage.find((item) => item.field === "融资历史").status,
    "sufficient"
  );
  assert.ok(merged.queries.some((item) => item.query === "蓝海智能 CEO"));
  assert.equal(
    merged.gaps.some((item) => item.field === "融资历史"),
    false
  );
  assert.equal(merged.methodology.id, "startupresearch_highlights");
});
