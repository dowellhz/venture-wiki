"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  buildFallbackIndustryResearchPlan,
  normalizeIndustryResearchPlan
} = require("../report/industry-research-plan-schema.js");

test("industry research plan keeps template sections and adds bounded dynamic topics", () => {
  const result = normalizeIndustryResearchPlan({
    objective: "研究国产算力下的 Token 效率与创业机会",
    questions: [{
      id: "q_token",
      question: "国产芯片上的单位 Token 成本如何优化？",
      importance: "critical",
      evidenceTypes: ["官方技术文档", "性能基准"]
    }],
    sections: [{
      id: "s_stack",
      title: "软硬件协同降本路径",
      templateSection: "技术变化",
      questionIds: ["q_token"],
      requiredEvidence: ["官方技术文档"],
      claimRisk: "high"
    }],
    queryGroups: [{
      id: "search_stack",
      sectionIds: ["s_stack"],
      queries: ["国产 AI 芯片 大模型推理 Token 成本 编译器"],
      preferredSourceTypes: ["official"]
    }]
  }, {
    title: "国产算力背景下的大模型 Token 效率",
    template: "industry_overview"
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan.templateCoverage.complete, true);
  assert.ok(result.plan.sections.some((section) => section.title === "行业规模"));
  assert.ok(result.plan.sections.some((section) => section.title === "软硬件协同降本路径"));
  assert.ok(result.plan.queryGroups.some((group) => group.queries.some((query) => /国产 AI 芯片/.test(query))));
});

test("industry research fallback produces an executable template plan", () => {
  const plan = buildFallbackIndustryResearchPlan({
    title: "具身智能",
    template: "industry_overview",
    requirements: ["重点研究商业化"],
    reason: "model timeout",
    generatedAt: "2026-07-26T00:00:00.000Z"
  });

  assert.equal(plan.status, "fallback");
  assert.equal(plan.fallbackReason, "model timeout");
  assert.equal(plan.templateCoverage.complete, true);
  assert.equal(plan.sections.length, 9);
  assert.equal(plan.queryGroups.length, 9);
  assert.ok(plan.queryGroups.every((group) => group.queries.length > 0));
});

test("industry research plan rejects non-object model output", () => {
  const result = normalizeIndustryResearchPlan([], {
    title: "AI 存储",
    template: "technical"
  });

  assert.equal(result.ok, false);
  assert.match(result.error, /未返回对象/);
});
