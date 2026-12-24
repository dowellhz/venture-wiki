"use strict";

const {
  createPaperSourceStepActions
} = require("./paper-workflow-source-step-actions.js");
const {
  createAnalysisAction
} = require("./paper-workflow-analysis-step-action.js");
const {
  createFinalizationAction
} = require("./paper-workflow-finalization-step-action.js");
const {
  createPaperCompletionStepActions
} = require("./paper-workflow-completion-step-actions.js");

function createPaperWorkflowStepActions(deps = {}) {
  return {
    ...createPaperSourceStepActions(deps),
    analysis: createAnalysisAction(deps),
    finalization: createFinalizationAction(deps),
    ...createPaperCompletionStepActions(deps)
  };
}

module.exports = {
  createPaperWorkflowStepActions
};
