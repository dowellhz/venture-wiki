"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  ignoreEntrySourceWarning,
  removeEntrySourceReference
} = require("../entry/entry-source-ref-model.js");

test("source reference removal preserves unrelated concurrent fields", () => {
  const result = removeEntrySourceReference(
    { id: "entry_1", sourceIds: ["source_1"], concurrent: "entry-new" },
    {
      id: "source_1",
      usedBy: ["entry_1"],
      publicPages: [{ url: "https://example.com" }],
      concurrent: "source-new"
    },
    { refKind: "url", refIndex: 0, updatedAt: "now" }
  );
  assert.deepEqual(result.entry.sourceIds, []);
  assert.equal(result.entry.concurrent, "entry-new");
  assert.deepEqual(result.source.publicPages, []);
  assert.equal(result.source.concurrent, "source-new");
});

test("source warning ignore unlinks and marks the locked source", () => {
  const result = ignoreEntrySourceWarning(
    { id: "entry_1", sourceIds: ["source_1"] },
    { id: "source_1", usedBy: ["entry_1"] },
    { updatedAt: "now", reason: "wrong entity" }
  );
  assert.deepEqual(result.entry.sourceIds, []);
  assert.deepEqual(result.source.usedBy, []);
  assert.equal(result.source.ignoredForIngest, true);
  assert.equal(result.source.ignoredReason, "wrong entity");
});
