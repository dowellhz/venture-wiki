"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperParseStep(options = {}) {
  return createPaperWorkflowActionStep("paper-parse", "parse", options);
}

module.exports = { createPaperParseStep };
