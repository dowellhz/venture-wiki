"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { finalizeIndustryResearch } = require("../report/industry-research-finalize-service.js");
const { resolveIndustryResearchTemplate } = require("../report/industry-research-templates.js");

test("industry research finalizer publishes complete reports with evidence warnings", async () => {
  const planning = {
    status: "generated",
    sections: [{ id: "s1", title: "技术定义", claimRisk: "medium" }],
    queryGroups: [{ id: "search_s1" }]
  };
  const result = await finalizeIndustryResearch({
    title: "Token 效率",
    template: resolveIndustryResearchTemplate("technical"),
    initialResult: {
      threadId: "thread_1",
      execution: { observable: true, successfulResearchCalls: 1 }
    },
    activeResult: {
      threadId: "thread_1",
      report: technicalReport(),
      figures: [],
      execution: { observable: true, successfulResearchCalls: 1 }
    },
    seedPages: [],
    planning,
    planningResult: { model: "reasoning-model", durationMs: 500 },
    hydratedResult: {
      relevanceError: "",
      sectionCoverage: {
        total: 1,
        covered: 0,
        sections: [{ sectionId: "s1", title: "技术定义", covered: false }]
      }
    },
    publicPages: [],
    reportIntegrity: { blocking: false, complete: true },
    factFindings: [],
    repair: { attempted: false, ok: false, error: "", threadId: "" },
    now: () => "2026-07-26T00:00:00.000Z"
  });

  assert.equal(result.autoPublishEligible, true);
  assert.deepEqual(result.researchPlan.blockingReasons, []);
  assert.ok(result.researchPlan.warnings.some((warning) => /未抓取到可核验来源/.test(warning)));
  assert.equal(result.researchPlan.planningModel, "reasoning-model");
  assert.equal(result.researchPlan.queryCoverage.measurement, "research_tool_calls");
});

function technicalReport() {
  return [
    "# 摘要", "摘要。",
    "# 技术定义", "技术定义。",
    "# 问题背景", "问题背景。",
    "# 核心原理", "核心原理。",
    "# 技术路线", "技术路线。",
    "# 代表论文与项目", "代表项目。",
    "# 成熟度评估", "成熟度。",
    "# 技术瓶颈", "技术瓶颈。",
    "# 应用场景", "应用场景。",
    "# 未来演进", "未来演进。",
    "# 参考来源", "https://example.com",
    "扩展正文。".repeat(240)
  ].join("\n\n");
}
