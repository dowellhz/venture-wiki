"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperFinalizationStep(options = {}) {
  return createPaperWorkflowActionStep("paper-finalization", "finalization", options);
}

module.exports = { createPaperFinalizationStep };
