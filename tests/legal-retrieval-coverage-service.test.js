"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { ensureRetrievalCoverage } = require("../legal-document/legal-retrieval-coverage-service.js");

test("retrieval coverage preserves candidates from independent query routes", () => {
  const candidates = [
    { id: "a1", fileId: "file_a", score: 10, retrievalQueryIndexes: [0] },
    { id: "a2", fileId: "file_a", score: 9, retrievalQueryIndexes: [0] },
    { id: "b1", fileId: "file_b", score: 8, retrievalQueryIndexes: [1] }
  ];

  const result = ensureRetrievalCoverage({
    hits: candidates.slice(0, 2),
    candidates,
    queryCount: 2,
    limit: 2
  });

  assert.deepEqual(result.hits.map((hit) => hit.id), ["a1", "b1"]);
  assert.equal(result.trace.coverageStatus, "covered");
  assert.equal(result.trace.coveredRetrievalQueryCount, 2);
  assert.deepEqual(result.trace.coverageAddedChunkIds, ["b1"]);
});

test("retrieval coverage records partial status when a query route has no evidence", () => {
  const candidates = [{ id: "a1", fileId: "file_a", retrievalQueryIndexes: [0] }];
  const result = ensureRetrievalCoverage({ hits: candidates, candidates, queryCount: 2, limit: 2 });

  assert.equal(result.trace.coverageStatus, "partial");
  assert.equal(result.trace.coveredRetrievalQueryCount, 1);
});

test("retrieval coverage keeps file diversity when multiple files are available", () => {
  const candidates = [
    { id: "a1", fileId: "file_a", retrievalQueryIndexes: [0] },
    { id: "a2", fileId: "file_a", retrievalQueryIndexes: [0] },
    { id: "b1", fileId: "file_b", retrievalQueryIndexes: [0] }
  ];
  const result = ensureRetrievalCoverage({ hits: candidates.slice(0, 2), candidates, queryCount: 1, limit: 2 });

  assert.ok(result.hits.some((hit) => hit.fileId === "file_b"));
});
