"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { resolveMarkdownGenerationCheckpoint: resolve } = require("../ingest/markdown-generation-checkpoint.js");
const revisions = { polish: "p2", summary: "s2" };
test("Markdown generation keeps only stages whose upstream dependencies remain compatible", () => {
  const saved = { revisions, result: { draft: { id: "d" } } };
  assert.equal(resolve({ saved, revisions }).complete, saved);
  assert.equal(resolve({ saved, revisions: { ...revisions, summary: "s3" } }).partial.stage, "polished");
  assert.equal(resolve({ saved, revisions: { ...revisions, polish: "p3" } }).partial.stage, "parsed");
  assert.equal(resolve({ saved: { result: saved.result }, revisions }).partial.stage, "parsed");
});
test("new partial generation wins over an obsolete complete receipt", () => {
  const saved = { revisions: { polish: "old", summary: "old" }, result: { marker: "old" } };
  const partial = { stage: "polished", revisions, result: { marker: "new" } };
  const actual = resolve({ saved, partial, revisions });
  assert.equal(actual.complete, null); assert.equal(actual.partial.result.marker, "new"); assert.equal(actual.partial.stage, "polished");
});
