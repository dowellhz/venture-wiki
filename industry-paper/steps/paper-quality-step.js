"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperQualityStep(options = {}) {
  return createPaperWorkflowActionStep("paper-quality", "quality", options);
}

module.exports = { createPaperQualityStep };
