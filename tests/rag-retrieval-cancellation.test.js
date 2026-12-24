"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createRetrievalService } = require("../rag/embedding-rag/retrieval-service.js");
const { createSectionEvidenceService } = require("../rag/embedding-rag/section-evidence-service.js");
for (const mode of ["database", "sections"]) {
  test(`${mode} retrieval stops after cancellation during its first vector query`, async () => {
    const controller = new AbortController(), reason = new Error("RAG deadline");
    let searches = 0, embeddings = 0;
    const deps = {
      templates: { 公司: ["CEO", "核心业务"] },
      embedTexts: async () => { embeddings++; return [[1, 0], [0, 1]]; },
      vectorStore: { isEnabled: () => true, search: async options => {
        assert.equal(options.signal, controller.signal); searches++;
        controller.abort(reason); return [{ id: "late", content: "late evidence" }];
      } },
      rerankerService: { rerank: () => assert.fail("must not rerank after cancellation") },
      audit: { record: () => assert.fail("must not turn cancellation into database failure") }
    };
    const run = mode === "database"
      ? () => createRetrievalService(deps).retrieveDatabaseChunks({ companyName: "Acme" }, [{ text: "query" }], { signal: controller.signal })
      : () => createSectionEvidenceService(deps).buildSectionEvidenceContext({ companyName: "Acme" }, { signal: controller.signal });
    await assert.rejects(run(), error => error === reason);
    assert.equal(searches, 1); assert.equal(embeddings, 1);
    await assert.rejects(run(), error => error === reason);
    assert.equal(searches, 1); assert.equal(embeddings, 1);
  });
}
test("chunk retrieval does not start reranking after late embeddings complete", async () => {
  const controller = new AbortController(), reason = new Error("cancelled");
  const service = createRetrievalService({
    embedTexts: async () => { controller.abort(reason); return [[1, 0]]; },
    rerankerService: { rerank: () => assert.fail("must not rerank cancelled chunks") }
  });
  await assert.rejects(service.retrieveChunks([{ index: 0, text: "body" }], [{ text: "query" }], { signal: controller.signal }), error => error === reason);
});
