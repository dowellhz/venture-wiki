"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntrySearchIndexService,
  entrySearchSourceId
} = require("../entry/entry-search-index-service.js");

test("entry search index writes a dedicated vector document from the structured projection", async () => {
  const writes = [];
  const vectorWrites = [];
  const entry = {
    id: "company_1",
    title: "蓝海智能",
    type: "公司",
    summary: "具身智能平台",
    companyIntroData: { products: { content: "机器人基础模型" } }
  };
  const service = createEntrySearchIndexService({
    vectorStore: {
      isEnabled: () => true,
      upsertDocument: async (payload) => {
        vectorWrites.push(payload);
        return { ok: true, chunks: 1 };
      }
    },
    embeddingService: {
      embedTexts: async (texts) => texts.map(() => [0.1, 0.2, 0.3])
    },
    readEntryById: async () => entry,
    updateEntrySearchDocument: async (_entryId, artifact) => {
      writes.push({ ...entry, ...artifact });
      return { ok: true };
    },
    now: () => "2026-07-20T00:00:00.000Z"
  });

  const result = await service.indexEntry({ entryId: entry.id });

  assert.equal(result.ok, true);
  assert.equal(result.method, "structured");
  assert.equal(writes[0].searchDocumentMeta.method, "structured");
  assert.equal(vectorWrites[0].document.id, entrySearchSourceId(entry.id));
  assert.equal(vectorWrites[0].document.metadata.entryId, entry.id);
  assert.match(vectorWrites[0].chunks[0].content, /机器人基础模型/);
  assert.deepEqual(vectorWrites[0].chunks[0].embedding, [0.1, 0.2, 0.3]);
});

test("entry search index prefers AI artifacts for long reports and falls back on failure", async () => {
  const entry = {
    id: "industry_1",
    title: "具身智能行业研究",
    type: "行业",
    summary: "行业摘要",
    companyIntro: "行业正文".repeat(1500)
  };
  const documents = [];
  const createService = (distillSearchDocument) => createEntrySearchIndexService({
    vectorStore: {
      isEnabled: () => true,
      upsertDocument: async (payload) => {
        documents.push(payload);
        return { ok: true };
      }
    },
    embeddingService: { embedTexts: async () => [[1, 2]] },
    readEntryById: async () => entry,
    updateEntrySearchDocument: async () => ({ ok: true }),
    distillSearchDocument
  });

  const aiResult = await createService(async () => ({
    ok: true,
    model: "deepseek-test",
    artifact: {
      oneLinePositioning: "具身智能产业研究",
      keyConclusions: ["模型与硬件协同发展"]
    }
  })).indexEntry({ entryId: entry.id });
  const fallbackResult = await createService(async () => ({
    ok: false,
    error: "model unavailable"
  })).indexEntry({ entryId: entry.id });

  assert.equal(aiResult.method, "ai");
  assert.match(documents[0].chunks[0].content, /模型与硬件协同发展/);
  assert.equal(fallbackResult.method, "structured");
});

test("entry search index deletes only the synthetic entry document", async () => {
  const calls = [];
  const service = createEntrySearchIndexService({
    vectorStore: {
      deleteBySourceIds: async (ids) => {
        calls.push(ids);
        return { ok: true, deletedDocuments: 1 };
      }
    }
  });

  const result = await service.deleteEntry("entry_1");

  assert.equal(result.ok, true);
  assert.deepEqual(calls, [["wiki-entry:entry_1"]]);
});

test("entry search index skips unchanged vector artifacts", async () => {
  let current = null;
  let embeddingCalls = 0;
  const entry = { id: "company_incremental", title: "增量公司", type: "公司", summary: "企业软件" };
  const service = createEntrySearchIndexService({
    vectorStore: {
      isEnabled: () => true,
      readDocumentState: async () => current,
      reconcileDocument: async ({ document, chunks }) => {
        current = {
          id: document.id,
          metadata: document.metadata,
          chunks: chunks.map((chunk) => ({ metadata: chunk.metadata, embeddingDim: chunk.embeddingDim }))
        };
        return { ok: true };
      }
    },
    embeddingService: {
      resolveEmbeddingIdentity: () => ({ provider: "test", model: "embed-v1", dimensions: 2 }),
      embedTexts: async () => {
        embeddingCalls += 1;
        return [[0.1, 0.2]];
      }
    },
    readEntryById: async () => entry,
    updateEntrySearchDocument: async () => ({ ok: true })
  });

  const first = await service.indexEntry({ entryId: entry.id });
  const second = await service.indexEntry({ entryId: entry.id });

  assert.equal(first.ok, true);
  assert.equal(second.skipped, true);
  assert.equal(second.reason, "unchanged");
  assert.equal(embeddingCalls, 1);
});

test("entry search index rebuilds when the embedding model changes", async () => {
  let current = null;
  let model = "embed-v1";
  let embeddingCalls = 0;
  const entry = { id: "company_model", title: "模型公司", type: "公司", summary: "AI 平台" };
  const service = createEntrySearchIndexService({
    vectorStore: {
      isEnabled: () => true,
      readDocumentState: async () => current,
      reconcileDocument: async ({ document, chunks }) => {
        current = { metadata: document.metadata, chunks: [{ embeddingDim: chunks[0].embeddingDim }] };
        return { ok: true };
      }
    },
    embeddingService: {
      resolveEmbeddingIdentity: () => ({ provider: "test", model, dimensions: 2 }),
      embedTexts: async () => {
        embeddingCalls += 1;
        return [[0.1, 0.2]];
      }
    },
    readEntryById: async () => entry,
    updateEntrySearchDocument: async () => ({ ok: true })
  });

  await service.indexEntry({ entryId: entry.id });
  model = "embed-v2";
  const rebuilt = await service.indexEntry({ entryId: entry.id });

  assert.equal(rebuilt.skipped, undefined);
  assert.equal(embeddingCalls, 2);
});

test("entry search index reuses current AI distillation when source, prompt and model are unchanged", async () => {
  let stored = {
    id: "industry_incremental",
    title: "增量行业研究",
    type: "行业",
    summary: "行业摘要",
    companyIntro: "行业长篇正文".repeat(1000)
  };
  let vectorState = null;
  let distillationCalls = 0;
  let embeddingCalls = 0;
  const service = createEntrySearchIndexService({
    vectorStore: {
      isEnabled: () => true,
      readDocumentState: async () => vectorState,
      reconcileDocument: async ({ document, chunks }) => {
        vectorState = { metadata: document.metadata, chunks: [{ embeddingDim: chunks[0].embeddingDim }] };
        return { ok: true };
      }
    },
    embeddingService: {
      resolveEmbeddingIdentity: () => ({ provider: "test", model: "embed-v1", dimensions: 2 }),
      embedTexts: async () => {
        embeddingCalls += 1;
        return [[0.1, 0.2]];
      }
    },
    readEntryById: async () => stored,
    updateEntrySearchDocument: async (_entryId, artifact) => {
      stored = { ...stored, ...artifact };
      return { ok: true };
    },
    resolveDistillationIdentity: () => ({ provider: "test", model: "llm-v1", promptVersion: 3 }),
    distillSearchDocument: async () => {
      distillationCalls += 1;
      return {
        ok: true,
        model: "llm-v1",
        artifact: { oneLinePositioning: "增量行业研究", keyConclusions: ["结论一"] }
      };
    }
  });

  await service.indexEntry({ entryId: stored.id });
  const repeated = await service.indexEntry({ entryId: stored.id });

  assert.equal(repeated.skipped, true);
  assert.equal(stored.searchDocumentMeta.promptVersion, 3);
  assert.equal(distillationCalls, 1);
  assert.equal(embeddingCalls, 1);
});


test("entry index binds vectors to their producing revision and rebuilds same-path changes", async () => {
  let revision = "v1", current = null, calls = 0;
  const writes = [];
  const identity = () => ({ provider: "local", model: "/unchanged/path", dimensions: 2, revision });
  const entry = { id: "revision_entry", title: "模型版本", type: "公司", summary: "原始资料" };
  const service = createEntrySearchIndexService({
    vectorStore: {
      isEnabled: () => true,
      readDocumentState: async () => current,
      reconcileDocument: async payload => {
        writes.push(payload);
        current = { metadata: payload.document.metadata, chunks: payload.chunks };
        return { ok: true };
      }
    },
    embeddingService: {
      resolveEmbeddingIdentity: async () => identity(),
      embedTextsWithIdentity: async () => {
        calls++;
        const produced = identity();
        revision = "v2";
        return { vectors: [[1, 0]], identity: produced };
      }
    },
    readEntryById: async () => entry,
    writeEntryRecord: async () => ({ ok: true })
  });
  await service.indexEntry({ entryId: entry.id });
  assert.equal(writes[0].chunks[0].embeddingModel, "local:/unchanged/path:2:v1");
  await service.indexEntry({ entryId: entry.id });
  assert.equal(writes[1].chunks[0].embeddingModel, "local:/unchanged/path:2:v2");
  assert.equal((await service.indexEntry({ entryId: entry.id })).skipped, true);
  assert.equal(calls, 2);
});
