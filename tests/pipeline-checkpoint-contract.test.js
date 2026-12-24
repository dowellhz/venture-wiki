"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { assertCheckpointPersisted } = require("../shared/pipeline-checkpoint-contract.js");

test("checkpoint acknowledgement preserves storage failures and concurrency classification", () => {
  for (const result of [false, { ok: false }]) {
    assert.throws(() => assertCheckpointPersisted(result), { code: "checkpoint_persistence_failed", category: "storage" });
  }
  assert.throws(() => assertCheckpointPersisted({ ok: false, conflict: true, error: "new owner" }), {
    message: "new owner", code: "conflict", category: "concurrency"
  });
  for (const result of [undefined, true, { ok: true, revision: 2 }]) assertCheckpointPersisted(result);
});
