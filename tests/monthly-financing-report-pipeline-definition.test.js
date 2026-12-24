"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const {
  MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION
} = require("../financing-trends/monthly-financing-report-pipeline-definition.js");
const { assertPipelineImplementation } = require("../workflow-runtime/pipeline-definition.js");

test("monthly financing report declares its complete durable workflow", () => {
  const definition = MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION;
  assert.equal(definition.owner, "reporting-delivery");
  assert.equal(definition.terminalStage, "publish");
  assert.equal(definition.stages.length, 13);
  assert.equal(definition.checkpointStages.includes("evidence"), true);
  assert.deepEqual(definition.checkpointStages, definition.stages.map((stage) => stage.name));
  assert.equal(definition.externalEffectStages.includes("research"), true);
  assert.equal(definition.externalEffectStages.includes("publish"), true);
  assert.equal(assertPipelineImplementation(definition, {
    stages: definition.stages.map((stage) => stage.name)
  }), true);
});

test("monthly financing production CLI binds the authoritative definition", () => {
  const source = fs.readFileSync(path.resolve(__dirname, "../scripts/financing-trend-report.mjs"), "utf8");
  const runner = fs.readFileSync(
    path.resolve(__dirname, "../financing-trends/monthly-financing-report-runner.mjs"),
    "utf8"
  );
  assert.match(source, /createMonthlyFinancingReportRunner/);
  assert.match(runner, /definition:\s*MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION/);
});
