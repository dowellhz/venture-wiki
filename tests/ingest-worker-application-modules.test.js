"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIngestWorkerApplicationModules
} = require("../scripts/ingest-worker-application-modules.js");

test("ingest worker composes QA and Identity through their versioned contracts", async () => {
  const decisions = [];
  const runtime = await createIngestWorkerApplicationModules({
    qaEngine: {
      answerQuestion: async (message) => ({ ok: true, answer: message.question })
    },
    identityRepository: {
      isEnabled: () => true,
      findEntityAliasCandidates: async () => [],
      findEntityIdentifierCandidates: async () => [],
      recordEntityResolutionDecision: async (decision) => {
        decisions.push(decision);
        return { ok: true };
      }
    }
  });

  const answer = await runtime.qaContractService.answerQuestion({ question: "核心业务？" });
  const resolution = await runtime.resolveEntityBeforeCreate({
    entityType: "company",
    name: "示例公司",
    scopeKey: "cn:candidate",
    subjectType: "entry",
    subjectId: "entry_1",
    subjectRevision: "revision_1"
  });

  assert.equal(answer.answer, "核心业务？");
  assert.equal(resolution.ok, true);
  assert.equal(resolution.allowCreate, true);
  assert.equal(decisions.length, 1);
  assert.deepEqual(
    runtime.applicationModuleCatalog.describe().map((item) => item.name),
    ["retrieval-qa", "entity-identity"]
  );
  await runtime.applicationModuleCatalog.dispose();
});

test("ingest worker does not expose Identity create resolution without durable storage", async () => {
  const runtime = await createIngestWorkerApplicationModules({
    qaEngine: { answerQuestion: async () => ({ ok: true }) },
    identityRepository: { isEnabled: () => false }
  });

  assert.equal(runtime.resolveEntityBeforeCreate, null);
  await runtime.applicationModuleCatalog.dispose();
});
