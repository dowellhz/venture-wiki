"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createWorkerQaService } = require("../qa/worker-qa-service-factory.js");

test("worker QA factory composes QA and durable knowledge-gap services", async () => {
  const service = createWorkerQaService({
    repository: {},
    appendAuditEvent: async () => {}
  });

  const result = await service.answerQuestion({ question: "" });

  assert.equal(result.ok, false);
  assert.equal(result.error, "问题不能为空");
});
