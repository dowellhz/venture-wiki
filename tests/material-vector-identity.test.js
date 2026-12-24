"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMaterialVectorIndexer } = require("../ingest/material/material-vector-indexer.js");

function fixture(generate, context = {}) {
  let state = null, writes = 0, cleanups = 0;
  const identity = revision => ({ provider: "test", model: "same-path", dimensions: 2, revision });
  const indexer = createMaterialVectorIndexer({
    vectorStore: {
      isEnabled: () => true,
      readDocumentState: async () => state,
      reconcileDocument: async ({ document, chunks }) => {
        writes++;
        state = { metadata: document.metadata, chunks: structuredClone(chunks) };
        return { ok: true };
      },
      deleteUnlistedDocumentsBySourceId: async () => { cleanups++; return { ok: true }; }
    },
    embeddingService: {
      resolveEmbeddingIdentity: async () => identity("v1"),
      embedTextsWithIdentity: async (texts, supplied) => {
        assert.equal(supplied, context);
        return { vectors: texts.map(() => [1, 0]), identity: identity(await generate(texts)) };
      }
    },
    intakeRules: { rag: { chunkSize: 200, chunkOverlap: 20 } },
    normalizeWikiText: text => text, cleanPublicPageText: text => text
  });
  return {
    index: text => indexer.indexMaterial({ source: { id: "source", title: "Acme", type: "upload" },
      material: { text }, companyName: "Acme", context }),
    snapshot: () => ({ state: structuredClone(state), writes, cleanups })
  };
}

test("material index rejects a second model change before publishing mixed batches", async () => {
  const sizes = [];
  const f = fixture(async texts => { sizes.push(texts.length); return `v${sizes.length}`; });
  const text = Array.from({ length: 12 }, (_, i) => `第${i}段公司产品与经营资料。`.repeat(18)).join("\n\n");
  await f.index(text);
  const before = f.snapshot();
  await assert.rejects(f.index(text.replace("第11段公司产品", "第11段更新产品")), /space changed between material batches/);
  assert.equal(sizes.length, 3);
  assert.equal(sizes[1], 1);
  assert.ok(sizes[2] > 0);
  assert.deepEqual(f.snapshot(), before);
});

test("material index passes budget/checkpoint context and cancellation prevents vector writes", async () => {
  const controller = new AbortController();
  const context = { signal: controller.signal, modelCallBudget: { original: true }, checkpoint: async () => ({ ok: true }) };
  const f = fixture(async () => { controller.abort(new Error("lost execution")); return "v1"; }, context);
  await assert.rejects(f.index("公司主营企业软件与数据分析。".repeat(50)), /lost execution/);
  assert.deepEqual(f.snapshot(), { state: null, writes: 0, cleanups: 0 });
});

test("worker and archived job preserve the original execution context", async () => {
  const { runWorkerJob } = require("../ingest/ingest-worker-job-runtime.js");
  const { runMaterialVectorIndexJob } = require("../ingest/material/material-vector-index-job.js");
  const context = { signal: new AbortController().signal, jobId: "original", checkpoint: async () => ({ ok: true }) };
  let calls = 0;
  await runWorkerJob({ job: { id: "original", type: "material-vector-index",
    payload: { sourceId: "source", archivePath: "/fixture" } }, context,
    runtime: { postgresWikiStore: { writeSourceVectorIndexState: async () => ({ ok: true }) }, indexModelBudgetContextService: { prepare: async (_job, context) => ({ ok: true, context }) }, runMaterialVectorIndexJob, materialVectorIndexer: {
      indexArchivedMaterial: async input => { calls++; assert.equal(input.context, context); return { ok: true }; }
    } }
  });
  assert.equal(calls, 1);
});
