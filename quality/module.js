"use strict";

const { defineApplicationModule } = require("../core/application-module.js");
const { createEntryQualityDecision } = require("./entry-quality-decision.js");

const QUALITY_DECISION_MODULE_CAPABILITIES = Object.freeze({
  READER: "quality-decision.reader",
  SERVICE: "quality-decision.service"
});

function createQualityDecisionModule() {
  const capability = QUALITY_DECISION_MODULE_CAPABILITIES;
  return defineApplicationModule({
    name: "quality-decision",
    version: "1",
    requires: [capability.READER],
    provides: [capability.SERVICE],
    contracts: [
      { kind: "query", name: "quality.latest-decision", version: 1, role: "handles" }
    ],
    create: (context) => {
      const reader = context[capability.READER];
      if (typeof reader?.readLatestDecision !== "function") {
        throw new Error("Quality Decision reader method unavailable: readLatestDecision");
      }
      const service = Object.freeze({
        createDecision: createEntryQualityDecision,
        readLatestDecision: (message) => reader.readLatestDecision(message)
      });
      return {
        capabilities: { [capability.SERVICE]: service },
        contractHandlers: [{
          kind: "query",
          name: "quality.latest-decision",
          version: 1,
          handler: service.readLatestDecision
        }]
      };
    }
  });
}

module.exports = { QUALITY_DECISION_MODULE_CAPABILITIES, createQualityDecisionModule };
