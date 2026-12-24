"use strict";

const { definePipelineDefinition } = require("../workflow-runtime/pipeline-definition.js");

const MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION = definePipelineDefinition({
  name: "financing-report.monthly",
  owner: "reporting-delivery",
  version: 2,
  designVersion: "monthly-financing-report-pipeline-v2",
  inputRevisionVersion: "monthly-financing-report-input-v1",
  budget: { maxDurationMs: 45 * 60 * 1000, maxStageAttempts: 2, maxResearchCalls: 1 },
  stages: [
    effect("collect", "report-id:input-revision:collect", ["financing-events"]),
    effect("classify", "report-id:input-revision:classify", ["classification-manifest"]),
    effect("digest", "report-id:input-revision:digest", ["financing-digest"]),
    effect("themes", "report-id:input-revision:themes", ["investment-themes"]),
    effect("industry-snapshot", "report-id:input-revision:industry-snapshot", ["industry-research-snapshot"]),
    effect("company-context", "report-id:input-revision:company-context", ["company-context"]),
    effect("charts", "report-id:input-revision:charts", ["chart-plan"]),
    effect("research", "report-id:input-revision:research", ["research-report"]),
    effect("audit", "report-id:research-revision:audit", ["quality-decision"]),
    { name: "evidence", artifactKinds: ["research-evidence-bundle"] },
    effect("render", "report-id:research-revision:render", ["rendered-report"]),
    effect("persist", "report-id:content-revision:persist", ["retained-report-draft"]),
    effect("publish", "report-id:content-revision:publish", ["published-report"])
  ],
  terminalStage: "publish"
});

function effect(name, idempotencyKey, artifactKinds) {
  return { name, externalEffect: true, idempotencyKey, artifactKinds };
}

module.exports = { MONTHLY_FINANCING_REPORT_PIPELINE_DEFINITION };
