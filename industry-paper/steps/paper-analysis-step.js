"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperAnalysisStep(options = {}) {
  return createPaperWorkflowActionStep("paper-analysis", "analysis", options);
}

module.exports = { createPaperAnalysisStep };
