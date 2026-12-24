"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

test("knowledge maintenance subscriptions use the job lifecycle enqueue port", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "scripts", "knowledge-maintenance-worker.mjs"),
    "utf8"
  );

  assert.match(source, /enqueuePersistedJob:\s*coreRuntime\.lifecycle\.enqueue,/u);
  assert.doesNotMatch(source, /coreRuntime\.lifecycle\.enqueuePersistedJob/u);
  assert.match(source, /outboxEnabled \? \[createWorkflowRuntimeModule\(\)\] : \[\]/u);
  assert.match(source, /outboxEnabled \? coreRuntime\.outboxStore : null/u);
  assert.match(source, /outboxEnabled \? coreRuntime\.inboxStore : null/u);
  assert.doesNotMatch(source, /new PostgresOutboxStore/u);
  assert.doesNotMatch(source, /new PostgresInboxStore/u);
  assert.doesNotMatch(source, /store\.claimOutboxEvents/u);
});
