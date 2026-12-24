const assert = require("node:assert/strict");
const test = require("node:test");
const { buildPersonResearchPlan, buildPersonSearchNames, inferEnglishNameAliases } = require("../person/research/person-research-plan-service.js");

test("person research plan creates person-first and company-context queries for missing history fields", () => {
  const plan = buildPersonResearchPlan({
    person: { id: "person_1", title: "孙天祥", personFacts: [] },
    company: { id: "company_1", title: "Analemma" },
    companyAliases: ["日行迹智能"],
    role: "创始人兼 CEO"
  });

  assert.equal(plan.engine, "person_deep_research");
  assert.equal(plan.gaps.some((gap) => gap.key === "education"), true);
  assert.equal(plan.gaps.some((gap) => gap.key === "work_experience"), true);
  assert.equal(plan.queries.some((query) => query.includes("\"孙天祥\"") && !query.includes("\"Analemma\"") && !query.includes("\"日行迹智能\"")), true);
  assert.equal(plan.queries.some((query) => (query.includes("\"孙天祥\"") || query.includes("\"Tianxiang Sun\"")) && (query.includes("\"Analemma\"") || query.includes("\"日行迹智能\""))), true);
  assert.equal(plan.queries.some((query) => query.includes("官网")), true);
});

test("person research plan uses known English aliases for public queries", () => {
  const plan = buildPersonResearchPlan({
    person: { id: "person_1", title: "孙天祥", personFacts: [] },
    company: { id: "company_1", title: "Analemma" },
    role: "创始人兼 CEO"
  });

  assert.deepEqual(buildPersonSearchNames({ title: "孙天祥" }, "孙天祥"), ["孙天祥", "Tianxiang Sun"]);
  assert.equal(plan.knownContext.aliases.includes("Tianxiang Sun"), true);
  assert.equal(plan.queries.some((query) => query.includes("\"Tianxiang Sun\"") && !query.includes("\"Analemma\"")), true);
  assert.equal(plan.queries.some((query) => query.includes("\"Tianxiang Sun\"") && query.includes("\"Analemma\"")), true);
});

test("person research plan infers English name aliases for public search", () => {
  const plan = buildPersonResearchPlan({
    person: { id: "person_1", title: "胥昕", personFacts: [] },
    company: { id: "company_1", title: "星辰天合" },
    companyAliases: ["XSKY"],
    role: "联合创始人兼 CEO"
  });

  assert.deepEqual(inferEnglishNameAliases("胥昕"), ["Xin Xu"]);
  assert.equal(buildPersonSearchNames({ title: "胥昕" }, "胥昕").includes("Xin Xu"), true);
  assert.equal(plan.knownContext.aliases.includes("Xin Xu"), true);
  assert.equal(plan.queries.some((query) => query.includes("\"Xin Xu\"") && query.includes("\"XSKY\"")), true);
});

test("person research plan does not gap accepted education and work facts", () => {
  const plan = buildPersonResearchPlan({
    person: {
      id: "person_1",
      title: "孙天祥",
      personFacts: [
        { factType: "education", status: "accepted" },
        { factType: "work_experience", status: "accepted" }
      ]
    },
    company: { id: "company_1", title: "Analemma" },
    role: "CEO"
  });

  assert.equal(plan.groups.find((group) => group.key === "education").status, "sufficient");
  assert.equal(plan.groups.find((group) => group.key === "work_experience").status, "sufficient");
});
