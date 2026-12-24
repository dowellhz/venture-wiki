"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const { createDeferredHandler } = require("../entry/entry-workflow-deferred-handler.js");

test("deferred handler throws until initialized", () => {
  const handler = createDeferredHandler("approveDraftInState");

  assert.throws(
    () => handler.call({ id: "draft1" }),
    /approveDraftInState handler is not initialized/
  );
});

test("deferred handler delegates to assigned function", () => {
  const handler = createDeferredHandler("approveDraftInState");

  handler.set((draft, options) => ({ draft, options, ok: true }));

  assert.deepEqual(
    handler.call({ id: "draft1" }, { actor: "tester" }),
    { draft: { id: "draft1" }, options: { actor: "tester" }, ok: true }
  );
});

test("deferred handler rejects non-function assignments", () => {
  const handler = createDeferredHandler("approveDraftInState");

  assert.throws(
    () => handler.set(null),
    /approveDraftInState handler must be a function/
  );
});
