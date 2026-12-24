"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperMetadataStep(options = {}) {
  return createPaperWorkflowActionStep("paper-metadata", "metadata", options);
}

module.exports = { createPaperMetadataStep };
