"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperFetchStep(options = {}) {
  return createPaperWorkflowActionStep("paper-fetch", "fetch", options);
}

module.exports = { createPaperFetchStep };
