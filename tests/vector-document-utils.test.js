const assert = require("node:assert/strict");
const test = require("node:test");
const {
  buildChunkId,
  buildDocumentId,
  estimateTokens,
  stableHash
} = require("../shared/vector-document-utils.js");

test("vector document identifiers are stable and scoped by source", () => {
  const first = buildDocumentId("source_a", "uploaded.md");
  const repeated = buildDocumentId("source_a", "uploaded.md");
  const anotherSource = buildDocumentId("source_b", "uploaded.md");

  assert.equal(first, repeated);
  assert.notEqual(first, anotherSource);
  assert.match(first, /^source_a:[a-f0-9]{12}$/);
  assert.equal(buildChunkId(first, 3), `${first}:chunk:3`);
});

test("vector document utility hashes text and estimates Chinese token volume", () => {
  assert.equal(stableHash("内容"), stableHash("内容"));
  assert.equal(stableHash("内容").length, 64);
  assert.equal(estimateTokens("一二三四五"), 3);
  assert.equal(estimateTokens(""), 0);
});
