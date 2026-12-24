"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  ensureWorkflowCollections,
  upsertById,
  clonePlainObject,
  findEntryById,
  collectPreservedFieldsFromMergeDecisions,
  isStaleStateWriteError
} = require("../entry/entry-workflow-state-utils.js");

test("workflow state utilities initialize and preserve valid collections", () => {
  const entries = [{ id: "e1" }];
  const state = ensureWorkflowCollections({ entries, sources: null, drafts: {}, pipeline: "invalid" });
  assert.equal(state.entries, entries);
  assert.deepEqual(state.sources, []);
  assert.deepEqual(state.drafts, []);
  assert.deepEqual(state.pipeline, []);
  assert.deepEqual(ensureWorkflowCollections(), { entries: [], sources: [], drafts: [], pipeline: [] });
});

test("workflow state utilities upsert clones, merge and order records", () => {
  const records = [{ id: "a", title: "old", nested: { value: 1 } }];
  const replacement = { id: "a", title: "new", nested: { value: 2 } };
  upsertById(records, replacement);
  replacement.nested.value = 9;
  assert.deepEqual(records[0], { id: "a", title: "new", nested: { value: 2 } });
  upsertById(records, { id: "b" }, { prepend: true });
  upsertById(records, { id: "c" });
  assert.deepEqual(records.map(({ id }) => id), ["b", "a", "c"]);
  assert.equal(upsertById(null, { id: "x" }), undefined);
  assert.equal(upsertById(records, {}), undefined);
});

test("workflow state utilities clone, find, preserve decisions and classify stale writes", () => {
  assert.deepEqual(clonePlainObject(null), {});
  assert.deepEqual(findEntryById({ entries: [{ id: "e1" }] }, "e1"), { id: "e1" });
  assert.equal(findEntryById({}, "missing"), null);
  assert.deepEqual(collectPreservedFieldsFromMergeDecisions([
    null,
    { action: "accept", field: "摘要" },
    { action: "reject" },
    { action: "reject", field: "CEO" },
    { action: "reject", field: "融资历史", reason: "evidence" }
  ]), [{ field: "CEO", reason: "" }, { field: "融资历史", reason: "evidence" }]);
  assert.deepEqual(collectPreservedFieldsFromMergeDecisions({}), []);
  assert.equal(isStaleStateWriteError(new Error("State changed during long-running task")), true);
  assert.equal(isStaleStateWriteError("refusing stale content overwrite"), true);
  assert.equal(isStaleStateWriteError(null), false);
});
