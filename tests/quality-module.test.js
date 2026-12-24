"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  QUALITY_DECISION_MODULE_CAPABILITIES,
  createQualityDecisionModule
} = require("../quality/module.js");

test("quality module exposes revision-bound decisions without Entry mutations", async () => {
  const reads = [];
  const capability = QUALITY_DECISION_MODULE_CAPABILITIES;
  const catalog = await composeApplicationModules({
    capabilities: {
      [capability.READER]: {
        readLatestDecision: async (message) => {
          reads.push(message);
          return { decisionId: "decision_1", outcome: "allowed" };
        }
      }
    },
    modules: [createQualityDecisionModule()]
  });
  const result = await catalog.executeContract({
    kind: "query",
    name: "quality.latest-decision",
    version: 1,
    message: { subjectType: "entry", subjectId: "entry_1" }
  });

  assert.deepEqual(result, { decisionId: "decision_1", outcome: "allowed" });
  assert.deepEqual(reads, [{ subjectType: "entry", subjectId: "entry_1" }]);
  const service = catalog.getCapability(capability.SERVICE);
  assert.equal(typeof service.createDecision, "function");
  assert.equal("publish" in service, false);
  assert.equal("writeEntry" in service, false);
});
