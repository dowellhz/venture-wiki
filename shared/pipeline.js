"use strict";

class PipelineStep {
  constructor(name = "") {
    this.stepName = String(name || "").trim();
  }

  get name() {
    if (!this.stepName) throw new Error(`${this.constructor.name} must define a name`);
    return this.stepName;
  }

  async process() {
    throw new Error(`${this.constructor.name}.process must be implemented`);
  }
}

class Pipeline {
  constructor(steps = [], { catchErrors = false, onStepError = null } = {}) {
    this.steps = steps;
    this.catchErrors = Boolean(catchErrors);
    this.onStepError = typeof onStepError === "function" ? onStepError : null;
  }

  async execute(initialContext = {}) {
    let context = { ...initialContext };
    for (const step of this.steps) {
      if (context.shouldStop) break;
      const stepName = step.name;
      try {
        context = await step.process({ ...context, currentStep: stepName });
      } catch (error) {
        await this.onStepError?.({ step: stepName, context, error });
        if (!this.catchErrors) throw error;
        context = {
          ...context,
          shouldStop: true,
          failedStep: stepName,
          error: error.message || String(error),
          errorObject: error
        };
      }
    }
    return context;
  }
}

module.exports = { Pipeline, PipelineStep };
