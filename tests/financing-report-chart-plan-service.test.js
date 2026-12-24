"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { Result } = require("../shared/result.js");
const {
  createFinancingReportChartPlanService
} = require("../financing-analysis/financing-report-chart-plan-service.js");

test("AI selects report charts only by grounded candidate id", async () => {
  let prompt = "";
  const service = createFinancingReportChartPlanService({
    structuredJsonModelService: {
      generateJson: async (request) => {
        prompt = request.prompt;
        return Result.ok({
          model: "chart-planner",
          value: {
            selectedCharts: [
              { candidateId: "round-event-count", reason: "轮次结构最能解释资本偏好" },
              { candidateId: "invented-market-share", reason: "模型自行编造的图" }
            ]
          }
        });
      }
    },
    now: () => "2026-08-04T00:00:00.000Z"
  });

  const result = await service.planCharts(reportInput());

  assert.equal(result.ok, true);
  assert.equal(result.plan.status, "generated");
  assert.equal(result.plan.selectionMode, "hybrid");
  assert.equal(result.plan.selectedCandidateIds[0], "round-event-count");
  assert.equal(result.plan.selectedCandidateIds.includes("invented-market-share"), false);
  assert.equal(result.plan.charts.length, 2);
  assert.match(prompt, /只能返回已有 candidateId/);
  assert.match(prompt, /禁止新增图表、修改数字/);
});

test("chart planning model failure degrades to deterministic non-blocking selection", async () => {
  const service = createFinancingReportChartPlanService({
    structuredJsonModelService: { generateJson: async () => Result.fail("timeout") }
  });

  const result = await service.planCharts(reportInput());

  assert.equal(result.ok, true);
  assert.equal(result.plan.status, "fallback");
  assert.equal(result.plan.selectionMode, "fallback");
  assert.equal(result.plan.charts.length, 2);
  assert.match(result.plan.warnings[0], /timeout/);
  assert.deepEqual(result.plan.selectedCandidateIds, ["industry-event-count", "region-event-count"]);
});

test("chart planner does not select overlapping amount charts together", async () => {
  const service = createFinancingReportChartPlanService({
    structuredJsonModelService: {
      generateJson: async () => Result.ok({
        value: { selectedCandidateIds: ["amount-band-event-count", "amount-disclosure-count"] }
      })
    }
  });

  const result = await service.planCharts(reportInput());
  const amountSelections = result.plan.charts.filter((item) => ["amount_band", "disclosure"].includes(item.dimension));

  assert.equal(amountSelections.length, 1);
  assert.equal(result.plan.charts.length, 2);
});

function reportInput() {
  return {
    reportKind: "weekly",
    variant: "ai",
    from: "2026-07-27",
    to: "2026-08-02",
    events: [{
      companyName: "Agent A",
      region: "CN",
      financingRound: "Seed",
      financingAmount: "1000万元人民币",
      topicClassification: { layer: "agent" }
    }, {
      companyName: "Agent B",
      region: "OVERSEAS",
      financingRound: "Series A",
      financingAmount: "$5 million",
      topicClassification: { layer: "agent" }
    }, {
      companyName: "Infra C",
      region: "OVERSEAS",
      financingRound: "Series B",
      financingAmount: "未披露",
      topicClassification: { layer: "infrastructure" }
    }]
  };
}
