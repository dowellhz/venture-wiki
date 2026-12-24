"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const { createQaContractAdapter } = require("../server/server-qa-contract-adapter.js");
const { createQaContractAdapter: createDomainQaContractAdapter } = require("../qa/qa-contract-adapter.js");

test("server QA adapter is the shared Retrieval/QA domain adapter", () => {
  assert.equal(createQaContractAdapter, createDomainQaContractAdapter);
});

test("QA contract adapter routes Feishu-compatible questions through qa.answer.v1", async () => {
  const calls = [];
  const expected = { ok: true, answer: "contract answer" };
  const adapter = createQaContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        return expected;
      }
    }
  });
  const message = {
    entryId: "entry-1",
    question: "核心业务是什么？",
    conversationHistory: [{ role: "user", content: "介绍一下" }]
  };

  const result = await adapter.answerQuestion(message);

  assert.equal(result, expected);
  assert.deepEqual(calls, [{
    kind: "query",
    name: "qa.answer",
    version: 1,
    message
  }]);
});

test("QA contract adapter fails closed without a module catalog", () => {
  assert.throws(
    () => createQaContractAdapter(),
    /requires an application module catalog/
  );
});

test("ingest worker Entry regeneration uses the shared QA contract graph", () => {
  const compositionSource = fs.readFileSync(
    path.join(__dirname, "..", "scripts", "ingest-worker-application-modules.js"),
    "utf8"
  );
  const runtimeSource = fs.readFileSync(
    path.join(__dirname, "..", "scripts", "ingest-worker-service-composition.js"),
    "utf8"
  );
  const bootstrapSource = fs.readFileSync(
    path.join(__dirname, "..", "scripts", "ingest-worker-runtime-deps.js"),
    "utf8"
  );
  assert.match(compositionSource, /modules:\s*\[createRetrievalQaModule\(\), createEntityIdentityModule\(\)\]/);
  assert.match(runtimeSource, /qaService:\s*qaContractService/);
  assert.match(compositionSource, /name:\s*"identity\.resolve-before-create"/);
  assert.doesNotMatch(runtimeSource, /createEntityPreflightResolutionService/);
  assert.match(bootstrapSource, /applicationModuleCatalog\.dispose\(\)/);
});
