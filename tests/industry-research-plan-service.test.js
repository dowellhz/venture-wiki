"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { Result } = require("../shared/result.js");
const {
  buildIndustryResearchPlanPrompt,
  createIndustryResearchPlanService
} = require("../report/industry-research-plan-service.js");

test("industry research planner returns normalized structured plan", async () => {
  const audits = [];
  const service = createIndustryResearchPlanService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        assert.equal(request.operation, "industry_research_plan");
        assert.match(request.prompt, /不要输出思维链/);
        return Result.ok({
          model: "reasoning-model",
          value: {
            objective: "研究 Token 效率",
            questions: [{
              id: "q1",
              question: "软硬件协同如何降低单位 Token 成本？",
              importance: "high",
              evidenceTypes: ["官方技术文档"]
            }],
            sections: [{
              id: "s_custom",
              title: "编译器与算子协同",
              templateSection: "核心原理",
              questionIds: ["q1"],
              claimRisk: "high"
            }],
            queryGroups: [{
              id: "search_custom",
              sectionIds: ["s_custom"],
              queries: ["国产 AI 芯片 编译器 算子 大模型推理"],
              preferredSourceTypes: ["official"]
            }]
          }
        });
      }
    },
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    now: sequenceClock([
      "2026-07-26T00:00:00.000Z",
      "2026-07-26T00:00:01.000Z",
      "2026-07-26T00:00:02.000Z"
    ])
  });

  const result = await service.planResearch({
    title: "国产算力背景下的大模型 Token 效率",
    template: "technical"
  });

  assert.equal(result.ok, true);
  assert.equal(result.model, "reasoning-model");
  assert.equal(result.plan.status, "generated");
  assert.equal(result.plan.templateCoverage.complete, true);
  assert.ok(result.plan.sections.some((section) => section.title === "编译器与算子协同"));
  assert.equal(audits.at(-1).type, "industry.research.plan_completed");
});

test("industry research planner falls back without blocking generation", async () => {
  const service = createIndustryResearchPlanService({
    structuredJsonModelService: {
      generateJson: async () => Result.fail("model timeout")
    },
    now: () => "2026-07-26T00:00:00.000Z"
  });

  const result = await service.planResearchWithFallback({
    title: "具身智能",
    template: "industry_overview"
  });

  assert.equal(result.ok, true);
  assert.equal(result.plan.status, "fallback");
  assert.match(result.warning, /model timeout/);
  assert.equal(result.plan.templateCoverage.complete, true);
});

test("industry research plan prompt preserves fixed template contract", () => {
  const prompt = buildIndustryResearchPlanPrompt({
    title: "AI 推理效率",
    template: {
      key: "technical",
      label: "技术研究",
      focus: "技术路线",
      sections: ["核心原理", "技术路线"],
      requirements: ["引用技术文档"]
    },
    requirements: ["重点分析国产芯片"]
  });

  assert.match(prompt, /核心原理/);
  assert.match(prompt, /重点分析国产芯片/);
  assert.match(prompt, /company\|technology\|product/);
});

function sequenceClock(values) {
  let index = 0;
  return () => values[Math.min(index++, values.length - 1)];
}
