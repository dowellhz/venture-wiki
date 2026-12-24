"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createMaterialDocumentDerivation, createMaterialChunkDerivation } = require("../ingest/material/material-vector-derivation.js");
test("vector derivations retain compatible inputs and invalidate changed text, chunking or model space", () => {
  const chunking = { size: 200, overlap: 20 }, model = { provider: "test", model: "model", revision: "v1" };
  const chunk = createMaterialChunkDerivation("body", chunking, model);
  assert.deepEqual(createMaterialChunkDerivation("body", { ...chunking }, { ...model }), chunk);
  assert.notEqual(createMaterialChunkDerivation("changed", chunking, model).revision, chunk.revision);
  assert.notEqual(createMaterialChunkDerivation("body", { ...chunking, size: 300 }, model).revision, chunk.revision);
  assert.notEqual(createMaterialChunkDerivation("body", chunking, { ...model, revision: "v2" }).revision, chunk.revision);
  const doc = createMaterialDocumentDerivation({ contentHash: "h1" }, chunking, model);
  assert.notEqual(createMaterialDocumentDerivation({ contentHash: "h2" }, chunking, model).revision, doc.revision);
  assert.notEqual(createMaterialDocumentDerivation({ contentHash: "h1" }, chunking, { ...model, revision: "v2" }).revision, doc.revision);
});
