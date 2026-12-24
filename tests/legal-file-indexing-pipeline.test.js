"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createDurablePipelineStore } = require("./helpers/durable-pipeline-store.js");
const {
  LEGAL_FILE_INDEXING_PIPELINE_DEFINITION
} = require("../legal-document/legal-file-indexing-pipeline-definition.js");
const {
  createLegalFileIndexingService
} = require("../legal-document/legal-file-indexing-service.js");

test("legal file indexing declares bounded checkpointed external stages", () => {
  const definition = LEGAL_FILE_INDEXING_PIPELINE_DEFINITION;

  assert.deepEqual(definition.stages.map((stage) => stage.name), [
    "original-retained",
    "content-extracted",
    "index-persisted",
    "completed"
  ]);
  assert.equal(definition.stages.every((stage) => stage.checkpoint && stage.idempotencyKey), true);
  assert.equal(definition.budget.maxAttempts, 2);
  assert.equal(definition.terminalStage, "completed");
});

test("legal indexing resumes after checkpoint loss without repeating a committed embedding index", async () => {
  const checkpointStore = createDurablePipelineStore();
  const writeCheckpoint = checkpointStore.writePipelineCheckpoint;
  let lostIndexReceipt = false;
  checkpointStore.writePipelineCheckpoint = async (id, data, meta) => {
    if (data.stage === "index-persisted" && !lostIndexReceipt) {
      lostIndexReceipt = true;
      throw new Error("connection lost after index commit");
    }
    return writeCheckpoint(id, data, meta);
  };
  let file = {
    id: "legal_file_1",
    collectionId: "collection_1",
    name: "rules.txt",
    filename: "rules.txt",
    contentType: "text/plain",
    originalPath: "/retained/rules.txt",
    extractedPath: "",
    indexRevision: "",
    size: 12,
    status: "processing",
    indexingStatus: "processing"
  };
  let extractedText = "";
  let chunks = [];
  let extractionCalls = 0;
  let embeddingCalls = 0;
  let indexCommits = 0;
  const store = {
    updateFile: async (_id, patch) => (file = { ...file, ...patch }),
    saveExtractedText: async (_id, text) => { extractedText = text; return "/retained/extracted.md"; },
    readFileContent: async () => ({ file, text: extractedText }),
    readOriginalFile: async () => ({ file, buffer: Buffer.from("Section 1\nNotice is required.") }),
    replaceChunks: async (_id, nextChunks, options = {}) => {
      indexCommits += 1;
      chunks = structuredClone(nextChunks);
      file = { ...file, indexRevision: options.indexRevision };
    },
    listChunks: async () => structuredClone(chunks)
  };
  const service = createLegalFileIndexingService({
    store,
    pipelineCheckpointStore: checkpointStore,
    documentExtractionService: {
      extractFile: async () => {
        extractionCalls += 1;
        return { ok: true, engine: "fixture", text: "Section 1\nNotice is required." };
      }
    },
    vectorIndexService: {
      resolveEmbeddingIdentity: () => ({ provider: "fixture", model: "v1", dimensions: 2 }),
      embedChunks: async (inputChunks) => {
        embeddingCalls += 1;
        return { chunks: inputChunks.map((chunk) => ({ ...chunk, embedding: [1, 0], embeddingDim: 2 })) };
      }
    }
  });

  const first = await service.indexUploadedFile(file, { stagedPath: file.originalPath });
  assert.equal(first.pipeline.ok, false);
  assert.equal(first.retained, true);

  const resumed = await service.indexUploadedFile(file, {
    stagedPath: file.originalPath,
    manualRetry: true
  });

  assert.equal(resumed.file.indexingStatus, "indexed");
  assert.equal(resumed.pipeline.resumed, true);
  assert.equal(extractionCalls, 1);
  assert.equal(embeddingCalls, 1);
  assert.equal(indexCommits, 1);
  assert.equal(JSON.stringify(resumed.pipeline.checkpoint).includes("Notice is required"), false);
});
