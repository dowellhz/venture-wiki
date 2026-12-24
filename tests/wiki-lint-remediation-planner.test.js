const test = require("node:test");
const assert = require("node:assert/strict");
const {
  planLintRemediation,
  planLintRemediations,
  expandMissingField,
  splitPlanByTargetField,

} = require("../quality/wiki-lint-remediation-planner.js");

test("lint remediation planner keeps high-risk findings in manual review", () => {
  const plan = planLintRemediation({
    id: "finding1",
    status: "open",
    category: "cross_page_contradiction",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司"
  });

  assert.equal(plan.strategy, "manual_review");
  assert.equal(plan.autoApplyPolicy, "never");
  assert.equal(plan.riskLevel, "high");
  assert.deepEqual(plan.queries, []);
});

test("lint remediation planner uses existing sources for citation repair", () => {
  const plan = planLintRemediation({
    id: "finding1",
    status: "open",
    category: "citation_missing",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司"
  });

  assert.equal(plan.strategy, "existing_sources");
  assert.equal(plan.autoApplyPolicy, "deterministic_only");
  assert.deepEqual(plan.targetFields, ["citations"]);
});

test("lint remediation planner researches thin company intros", () => {
  const plan = planLintRemediation({
    id: "finding1",
    status: "open",
    category: "thin_company_intro",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司"
  });

  assert.equal(plan.strategy, "web_research");
  assert.equal(plan.autoApplyPolicy, "quality_gate");
  assert.deepEqual(plan.targetFields, [
    "summary",
    "sections.公司简介",
    "sections.核心业务",
    "sections.商业模式",
    "sections.产品与服务",
    "sections.经营进展"
  ]);
  assert.ok(plan.queries.some((query) => query.includes("商业模式")));
});

test("lint remediation planner schedules web research for medium-risk field gaps", () => {
  const plan = planLintRemediation({
    id: "finding1",
    status: "open",
    category: "company_field_gap",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    detail: { missingFields: ["CEO", "经营进展"] }
  }, {
    allowMediumRiskAutoApply: true
  });

  assert.equal(plan.strategy, "web_research");
  assert.equal(plan.autoApplyPolicy, "quality_gate");
  assert.deepEqual(plan.targetFields, ["sections.CEO", "sections.经营进展"]);
  assert.ok(plan.queries.some((query) => query.includes("测试公司")));
});

test("lint remediation planner uses strict CEO queries for explicit CEO gaps", () => {
  const plans = planLintRemediations([{
    id: "finding1",
    status: "open",
    category: "company_field_gap",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    detail: { missingFields: ["CEO"] }
  }], { limit: 5 });

  assert.equal(plans[0].targetField, "sections.CEO");
  assert.deepEqual(plans[0].queries, ["测试公司 CEO 首席执行官 Chief Executive Officer"]);
});

test("lint remediation planner lets quality gate decide web research fixes by default", () => {
  const plan = planLintRemediation({
    id: "finding1",
    status: "open",
    category: "company_field_gap",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    detail: { missingFields: ["成立时间"] }
  });

  assert.equal(plan.strategy, "web_research");
  assert.equal(plan.autoApplyPolicy, "quality_gate");
  assert.deepEqual(plan.targetFields, ["sections.成立时间"]);
});

test("lint remediation planner keeps quality gate even when medium-risk auto apply option is disabled", () => {
  const plan = planLintRemediation({
    id: "finding1",
    status: "open",
    category: "thin_ceo_profile",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司"
  }, {
    allowMediumRiskAutoApply: false
  });

  assert.equal(plan.strategy, "web_research");
  assert.equal(plan.autoApplyPolicy, "quality_gate");
});

test("lint remediation planner expands combined company fields", () => {
  const ceoPlan = planLintRemediation({
    id: "finding1",
    status: "open",
    category: "thin_ceo_profile",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司"
  });
  const fieldPlan = planLintRemediation({
    id: "finding2",
    status: "open",
    category: "company_field_gap",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    detail: { missingFields: ["CEO/创始团队", "客户/案例"] }
  });

  assert.deepEqual(expandMissingField("CEO/创始团队"), ["创始团队", "CEO"]);
  assert.deepEqual(ceoPlan.targetFields, ["sections.CEO"]);
  assert.ok(ceoPlan.queries.some((query) => query.includes("管理团队")));
  assert.ok(ceoPlan.queries.some((query) => query.includes("官网")));
  assert.deepEqual(fieldPlan.targetFields, ["sections.创始团队", "sections.CEO", "sections.客户/案例", "sections.经营进展"]);
});

test("lint remediation planner splits multi-field repairs into single-field plans for workers", () => {
  const plans = planLintRemediations([{
    id: "finding1",
    status: "open",
    category: "thin_ceo_profile",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司"
  }], { limit: 5 });

  assert.deepEqual(plans.map((plan) => plan.targetField), ["sections.CEO"]);
  assert.deepEqual(plans.map((plan) => plan.targetFields), [["sections.CEO"]]);
  assert(plans[0].queries.every((query) => query.includes("CEO")));
  assert(plans[0].queries.some((query) => query.includes("履历")));
});

test("lint remediation planner builds field-specific queries for scalar gaps", () => {
  const plans = planLintRemediations([{
    id: "finding1",
    status: "open",
    category: "company_field_gap",
    targetType: "entry",
    targetId: "entry1",
    title: "测试公司",
    detail: { missingFields: ["成立时间", "总部/所在地", "官网"] }
  }], { limit: 5 });

  const byField = new Map(plans.map((plan) => [plan.targetField, plan.queries]));
  assert.deepEqual(byField.get("sections.官网"), ["测试公司 官网 官方网站", "测试公司 official website"]);
  assert.deepEqual(byField.get("sections.总部/所在地"), ["测试公司 总部 地址 所在地 公司简介", "测试公司 官网 地址"]);
  assert.deepEqual(byField.get("sections.成立时间"), ["测试公司 成立时间 工商信息 公司简介", "测试公司 成立于 创立于 官网"]);
});

test("splitPlanByTargetField keeps single-field plans unchanged", () => {
  const [plan] = splitPlanByTargetField({
    findingId: "finding1",
    targetField: "sections.经营进展",
    targetFields: ["sections.经营进展"],
    queries: ["测试公司 最新 经营进展"]
  });

  assert.equal(plan.targetField, "sections.经营进展");
  assert.deepEqual(plan.targetFields, ["sections.经营进展"]);
});

test("lint remediation planner only plans open findings and respects limit", () => {
  const plans = planLintRemediations([
    { id: "f1", status: "resolved", category: "citation_missing", targetId: "e1" },
    { id: "f2", status: "open", category: "citation_missing", targetId: "e2" },
    { id: "f3", status: "open", category: "thin_ceo_profile", targetId: "e3", title: "A" }
  ], { limit: 1 });

  assert.equal(plans.length, 1);
  assert.equal(plans[0].findingId, "f3");
  assert.equal(plans[0].strategy, "web_research");
});

test("lint remediation planner fairly rotates targets before repeating one company", () => {
  const plans = planLintRemediations([
    { id: "f1", status: "open", category: "company_field_gap", targetId: "company1", title: "公司一", detail: { missingFields: ["官网"] } },
    { id: "f2", status: "open", category: "thin_ceo_profile", targetId: "company1", title: "公司一" },
    { id: "f3", status: "open", category: "company_field_gap", targetId: "company2", title: "公司二", detail: { missingFields: ["经营进展"] } }
  ], { limit: 2 });

  assert.deepEqual(plans.map((plan) => plan.findingId), ["f1", "f3"]);
});

test("lint remediation planner allows a second finding after all targets get a turn", () => {
  const plans = planLintRemediations([
    { id: "f1", status: "open", category: "company_field_gap", targetId: "company1", title: "公司一", detail: { missingFields: ["官网"] } },
    { id: "f2", status: "open", category: "thin_ceo_profile", targetId: "company1", title: "公司一" },
    { id: "f3", status: "open", category: "company_field_gap", targetId: "company2", title: "公司二", detail: { missingFields: ["经营进展"] } }
  ], { limit: 3 });

  assert.deepEqual(plans.map((plan) => plan.findingId), ["f1", "f3", "f2"]);
});

test("lint remediation planner prefers findings without recent remediation attempts", () => {
  const plans = planLintRemediations([
    {
      id: "f1",
      status: "open",
      category: "company_field_gap",
      targetId: "company1",
      title: "刚尝试公司",
      detail: {
        missingFields: ["官网"],
        remediation: { updatedAt: "2026-07-05T12:00:00.000Z" }
      }
    },
    { id: "f2", status: "open", category: "company_field_gap", targetId: "company2", title: "未尝试公司", detail: { missingFields: ["经营进展"] } }
  ], { limit: 1 });

  assert.equal(plans[0].findingId, "f2");
});
