"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperPublishStep(options = {}) {
  return createPaperWorkflowActionStep("paper-publish", "publish", options);
}

module.exports = { createPaperPublishStep };
