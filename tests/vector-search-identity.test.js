"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRetrievalService } = require("../rag/embedding-rag/retrieval-service.js");
const { createSectionEvidenceService } = require("../rag/embedding-rag/section-evidence-service.js");
const { buildVectorContexts } = require("../qa/vector-contexts.js");
const identity = { provider: "hash", model: "fallback", dimensions: 2, revision: "v2" };
const embeddingService = {
  embedTexts: () => assert.fail("must use per-call identity"),
  embedTextsWithIdentity: async texts => ({ vectors: texts.map(() => [1, 0]), identity })
};

test("database retrieval and QA pass actual fallback identity with every query", async () => {
  const calls = [];
  const vectorStore = { isEnabled: () => true, search: async input => { calls.push(input); return []; } };
  await createRetrievalService({ ...embeddingService, vectorStore }).retrieveDatabaseChunks(
    { companyName: "company", sourceIds: ["source"] }, [{ text: "query" }]);
  await buildVectorContexts({ title: "company", sourceIds: ["source"] }, "query", {
    embeddingService, vectorStore, audit: { record: () => assert.fail("unexpected failure") }
  });
  const beforeSections = calls.length;
  const sections = createSectionEvidenceService({ ...embeddingService, vectorStore });
  await sections.buildSectionEvidenceContext({ companyName: "company", type: "公司", sourceIds: ["source"] });
  assert.ok(calls.length > beforeSections);
  assert.ok(calls.every(input => input.embeddingModel === "hash:fallback:2:v2"));
});

test("in-memory retrieval rejects equally sized vectors from different model revisions", async () => {
  let call = 0;
  const service = createRetrievalService({ embedTextsWithIdentity: async texts => ({
    vectors: texts.map(() => [1, 0]), identity: { ...identity, revision: String(++call) }
  }) });
  await assert.rejects(service.retrieveChunks([{ text: "evidence", index: 0 }], [{ text: "query" }]), /identities differ/);
});
