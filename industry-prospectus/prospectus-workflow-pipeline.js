"use strict";

const { Pipeline, PipelineStep } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { assertPipelineImplementation } = require("../workflow-runtime/pipeline-definition.js");
const {
  PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION
} = require("./prospectus-workflow-pipeline-definition.js");

const STEPS = [
  ["prospectus-submit", "submit"],
  ["prospectus-fetch", "fetch"],
  ["prospectus-parse", "parse"],
  ["prospectus-analysis", "analysis"],
  ["prospectus-quality", "quality"],
  ["prospectus-persist", "persist"],
  ["prospectus-publish", "publish"]
];

class ProspectusWorkflowStep extends PipelineStep {
  constructor(name, actionName) {
    super(name);
    this.actionName = actionName;
  }

  async process(context = {}) {
    const action = context.actions?.[this.actionName];
    if (typeof action !== "function") throw new Error(`prospectus workflow action missing: ${this.actionName}`);
    try {
      const restored = await context.workflowCheckpoint?.restoreStage(this.name, context);
      if (restored) return restored;
      const next = await action(context);
      if (!next?.shouldStop || next?.finalResult?.ok === true) {
        await context.workflowCheckpoint?.saveStage(this.name, next);
      } else if (next?.finalResult?.ok === false) {
        await context.workflowCheckpoint?.saveFailure(
          new Error(next.finalResult.error || "prospectus workflow stage failed"),
          this.name
        );
      }
      return next;
    } catch (error) {
      await context.workflowCheckpoint?.saveFailure(error, this.name).catch(() => {});
      const fail = context.actions?.fail;
      if (typeof fail !== "function") throw error;
      return fail(context, error?.message || String(error || ""), this.name);
    }
  }
}

function createProspectusWorkflowPipeline() {
  assertPipelineImplementation(PROSPECTUS_WORKFLOW_PIPELINE_DEFINITION, {
    stages: STEPS.map(([name]) => name)
  });
  return new Pipeline(STEPS.map(([name, action]) => new ProspectusWorkflowStep(name, action)), {
    catchErrors: true,
    onStepError: async ({ step, context, error }) => context.actions?.fail?.(context, error?.message || String(error || ""), step)
  });
}

async function runProspectusWorkflow(initialContext = {}, { pipeline = createProspectusWorkflowPipeline() } = {}) {
  const started = await initialContext.workflowCheckpoint?.begin();
  if (started?.ok === false) return started;
  const context = await pipeline.execute(initialContext);
  if (context.finalResult) return context.finalResult;
  if (context.error || context.failedStep) {
    return Result.fail(context.error || "招股书解读失败", {
      prospectusId: context.prospectus?.id || "",
      status: "failed",
      failedStep: context.failedStep || context.currentStep || ""
    });
  }
  return Result.fail("招股书解读流程未产生结果", { prospectusId: context.prospectus?.id || "" });
}

module.exports = {
  createProspectusWorkflowPipeline,
  runProspectusWorkflow
};
