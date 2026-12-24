"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { buildRuntimeEntrypointProcessPattern } = require("../scripts/runtime-unit-process-pattern.js");

test("remote process patterns resolve entrypoint ownership from the production catalog", () => {
  assert.deepEqual(buildRuntimeEntrypointProcessPattern({
    entrypoint: "scripts/content-worker.mjs",
    expectedOwner: "content-worker"
  }), {
    entrypoint: "scripts/content-worker.mjs",
    owner: "content-worker",
    pattern: "node .*scripts/content-worker\\.mjs"
  });
  assert.throws(() => buildRuntimeEntrypointProcessPattern({
    entrypoint: "scripts/content-worker.mjs",
    expectedOwner: "knowledge-maintenance-worker"
  }), /not knowledge-maintenance-worker/);
});
