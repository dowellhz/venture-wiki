"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createEntrySearchIndexWorkerRuntime
} = require("../scripts/entry-search-index-worker-runtime.js");

test("entry search worker runtime composes indexing before relation completion", async () => {
  const captures = {};
  const postgresWikiStore = {
    readEntryById: async () => ({ id: "entry_1" }),
    writeEntryRecord: async () => ({ ok: true })
  };
  const runtime = createEntrySearchIndexWorkerRuntime({
    appendAuditEvent: async () => {},
    contentRelationConfig: { contentConnectionsEnabled: true },
    embeddingService: { embedTexts: async () => [[1]] },
    getModelConfig: () => ({}),
    now: () => "2026-07-31T00:00:00.000Z",
    postgresWikiStore,
    signalWithTimeout: () => ({}),
    vectorStore: {},
    createSearchDocumentDistiller: (deps) => {
      captures.distiller = deps;
      return {
        distillSearchDocument: async () => ({ ok: true }),
        resolveIdentity: () => ({ model: "test" })
      };
    },
    createIndexService: (deps) => {
      captures.index = deps;
      return { indexEntry: async () => ({ ok: true }) };
    },
    createRelationRepository: (deps) => {
      captures.relationRepository = deps;
      return { kind: "postgres-content-relation-repository" };
    },
    createRelationService: (deps) => {
      captures.relation = deps;
      return { enqueueEntryConnections: async () => ({ ok: true }) };
    },
    createCompletionService: (deps) => {
      captures.completion = deps;
      return { afterIndex: async () => ({ ok: true }) };
    }
  });

  assert.equal(typeof runtime.entrySearchIndexService.indexEntry, "function");
  assert.equal(typeof runtime.entrySearchIndexCompletionService.afterIndex, "function");
  assert.deepEqual(captures.relation.config, { contentConnectionsEnabled: true });
  assert.equal(captures.relationRepository.postgresWikiStore, postgresWikiStore);
  assert.deepEqual(captures.relation.repository, {
    kind: "postgres-content-relation-repository"
  });
  assert.equal(
    typeof captures.completion.contentRelationService.enqueueEntryConnections,
    "function"
  );
  assert.deepEqual(await captures.index.readEntryById("entry_1"), { id: "entry_1" });
});
