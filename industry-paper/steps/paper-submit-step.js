"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperSubmitStep(options = {}) {
  return createPaperWorkflowActionStep("paper-submit", "submit", options);
}

module.exports = { createPaperSubmitStep };
