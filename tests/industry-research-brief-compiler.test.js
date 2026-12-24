"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  compileIndustryResearchUnits
} = require("../report/industry-research-brief-compiler.js");
const {
  buildIndustryResearchPrompt
} = require("../report/industry-research-prompt-service.js");

test("industry research brief compiler compacts query groups into three research units", () => {
  const plan = buildPlan(8);
  const units = compileIndustryResearchUnits(plan);

  assert.equal(units.length, 3);
  assert.equal(units.flatMap((unit) => unit.queries).length, 8);
  assert.deepEqual(
    units.flatMap((unit) => unit.sectionIds),
    plan.queryGroups.flatMap((group) => group.sectionIds)
  );
  assert.ok(units.every((unit) => unit.queries.length >= 2));
});

test("industry research prompt requests parallel standalone ConductResearch units", () => {
  const prompt = buildIndustryResearchPrompt("Token 效率", "technical", [], [], buildPlan(8));

  assert.match(prompt, /首轮应分别调用 ConductResearch/);
  assert.match(prompt, /以下 3 个独立研究单元/);
  assert.match(prompt, /完整、独立的委派说明/);
  assert.doesNotMatch(prompt, /必须按查询组逐题检索/);
});

function buildPlan(count) {
  const sections = Array.from({ length: count }, (_, index) => ({
    id: `s${index + 1}`,
    title: `研究方向 ${index + 1}`
  }));
  return {
    objective: "研究单位 Token 成本",
    sections,
    queryGroups: sections.map((section, index) => ({
      id: `q${index + 1}`,
      sectionIds: [section.id],
      queries: [`查询 ${index + 1}`],
      preferredSourceTypes: ["official"]
    }))
  };
}
