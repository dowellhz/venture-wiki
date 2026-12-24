"use strict";

const { PipelineStep } = require("../../shared/pipeline.js");
const { recordStepTiming } = require("../paper-workflow-context.js");

class PaperWorkflowActionStep extends PipelineStep {
  constructor(name, actionName, { now = () => new Date().toISOString() } = {}) {
    super(name);
    this.actionName = actionName;
    this.now = now;
  }

  async process(context = {}) {
    const started = Date.now();
    const nextContext = {
      ...context,
      currentStepStartedAt: this.now()
    };
    const action = nextContext.actions?.[this.actionName];
    if (typeof action !== "function") throw new Error(`paper workflow action missing: ${this.actionName}`);
    const result = await action(nextContext);
    return recordStepTiming(result || nextContext, this.name, started, this.now);
  }
}

function createPaperWorkflowActionStep(name, actionName, options = {}) {
  return new PaperWorkflowActionStep(name, actionName, options);
}

module.exports = {
  PaperWorkflowActionStep,
  createPaperWorkflowActionStep
};
