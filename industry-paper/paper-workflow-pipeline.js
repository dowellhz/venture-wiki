"use strict";

const { Pipeline } = require("../shared/pipeline.js");
const { Result } = require("../shared/result.js");
const { createPaperSubmitStep } = require("./steps/paper-submit-step.js");
const { createPaperFetchStep } = require("./steps/paper-fetch-step.js");
const { createPaperParseStep } = require("./steps/paper-parse-step.js");
const { createPaperMetadataStep } = require("./steps/paper-metadata-step.js");
const { createPaperAnalysisStep } = require("./steps/paper-analysis-step.js");
const { createPaperFinalizationStep } = require("./steps/paper-finalization-step.js");
const { createPaperQualityStep } = require("./steps/paper-quality-step.js");
const { createPaperPersistStep } = require("./steps/paper-persist-step.js");
const { createPaperPublishStep } = require("./steps/paper-publish-step.js");

function createPaperWorkflowPipeline(options = {}) {
  return new Pipeline([
    createPaperSubmitStep(options),
    createPaperFetchStep(options),
    createPaperParseStep(options),
    createPaperMetadataStep(options),
    createPaperAnalysisStep(options),
    createPaperFinalizationStep(options),
    createPaperPersistStep(options),
    createPaperQualityStep(options),
    createPaperPublishStep(options)
  ], {
    catchErrors: true,
    onStepError: async ({ step, context, error }) => {
      await context?.actions?.fail?.(context, error?.message || String(error || ""), step);
    }
  });
}

async function runPaperWorkflowPipeline(initialContext = {}, options = {}) {
  const pipeline = options.pipeline || createPaperWorkflowPipeline(options);
  const context = await pipeline.execute(initialContext);
  if (context.finalResult) return context.finalResult;
  if (context.failedStep || context.error) {
    return Result.fail(context.error || "论文解读失败", {
      paperId: context.paper?.id || "",
      status: "failed",
      failedStep: context.failedStep || context.currentStep || ""
    });
  }
  return Result.fail("论文解读流程未产生结果", {
    paperId: context.paper?.id || "",
    status: context.paper?.status || "failed"
  });
}

module.exports = {
  createPaperWorkflowPipeline,
  runPaperWorkflowPipeline
};
