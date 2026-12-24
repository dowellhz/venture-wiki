"use strict";

function createQaContractAdapter({ applicationModuleCatalog } = {}) {
  if (typeof applicationModuleCatalog?.executeContract !== "function") {
    throw new Error("QA contract adapter requires an application module catalog");
  }

  return Object.freeze({
    answerQuestion: (message) => applicationModuleCatalog.executeContract({
      kind: "query",
      name: "qa.answer",
      version: 1,
      message
    })
  });
}

module.exports = { createQaContractAdapter };
