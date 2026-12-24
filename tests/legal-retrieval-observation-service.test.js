const assert = require("node:assert/strict");
const test = require("node:test");

const { buildRetrievalObservation } = require("../legal-document/legal-retrieval-observation-service.js");
const { createLegalRetrievalService } = require("../legal-document/legal-retrieval-service.js");

test("retrieval observation summarizes chunk coverage and selected candidates", () => {
  const files = [
    { id: "file_us", name: "美国法律.pdf" },
    { id: "file_cn", name: "中国法律.pdf" },
    { id: "file_empty", name: "新上传未切块.pdf" }
  ];
  const chunks = [
    { id: "chunk_1", fileId: "file_us", chunkIndex: 0, text: "notifiable transaction and covered activity" },
    { id: "chunk_2", fileId: "file_us", chunkIndex: 1, text: "prohibited transaction" },
    { id: "chunk_3", fileId: "file_cn", chunkIndex: 0, text: "境内投资监管" }
  ];
  const hits = [{ ...chunks[0], score: 12.34567, keywordScore: 4 }];
  const observation = buildRetrievalObservation({ chunks, files, hits, candidates: hits });

  assert.equal(observation.totalChunkCount, 3);
  assert.equal(observation.chunkFileCount, 2);
  assert.deepEqual(observation.selectedFileIds, ["file_us"]);
  assert.deepEqual(observation.selectedFileNames, ["美国法律.pdf"]);
  assert.equal(observation.filesWithoutChunks[0].fileId, "file_empty");
  assert.equal(observation.fileChunkCounts[0].fileId, "file_us");
  assert.equal(observation.fileChunkCounts[0].chunkCount, 2);
  assert.equal(observation.candidateSummaries[0].selected, true);
  assert.equal(observation.candidateSummaries[0].score, 12.3457);
});

test("legal retrieval trace exposes observable candidate summaries", () => {
  const service = createLegalRetrievalService();
  const files = [{ id: "file_us", name: "美国法律.pdf" }];
  const chunks = [
    {
      id: "chunk_notify",
      fileId: "file_us",
      chunkIndex: 0,
      sectionNumber: "850.401",
      sectionTitle: "Notification",
      text: "A U.S. person must notify Treasury for a notifiable transaction involving covered activity."
    },
    {
      id: "chunk_other",
      fileId: "file_us",
      chunkIndex: 1,
      text: "General definitions."
    }
  ];
  const result = service.retrieve({
    question: "Which notifiable transaction requires notice?",
    chunks,
    files,
    limit: 1
  });

  assert.equal(result.trace.totalChunkCount, 2);
  assert.equal(result.trace.hitCount, 1);
  assert.equal(result.trace.selectedHitSummaries.length, 1);
  assert.equal(result.trace.selectedHitSummaries[0].chunkId, "chunk_notify");
  assert.equal(result.trace.selectedFileNames[0], "美国法律.pdf");
  assert.match(result.trace.candidateSummaries[0].textPreview, /notifiable transaction/);
});
