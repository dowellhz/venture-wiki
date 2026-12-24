"use strict";

const { createPaperWorkflowActionStep } = require("./paper-step-action.js");

function createPaperPersistStep(options = {}) {
  return createPaperWorkflowActionStep("paper-persist", "persist", options);
}

module.exports = { createPaperPersistStep };
