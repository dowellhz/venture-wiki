"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const {
  adaptBatchIngestRuns
} = require("../operations/operation-run-batch-ingest-adapter.js");

test("batch ingest adapter projects aggregate queue progress", () => {
  const [run] = adaptBatchIngestRuns({
    ok: true,
    batches: [{
      batchId: "batch_1",
      createdAt: "2026-07-31T08:00:00.000Z",
      updatedAt: "2026-07-31T08:01:00.000Z",
      metrics: {
        total: 8,
        pending: 3,
        running: 1,
        succeeded: 4,
        failed: 0,
        discarded: 0
      }
    }]
  });

  assert.equal(run.id, "batch_ingest:batch_1");
  assert.equal(run.state, "running");
  assert.equal(run.outcome, "");
  assert.equal(run.blocking, false);
  assert.match(run.message, /成功 4\/8/);
  assert.deepEqual(run.metrics, {
    batchTotal: 8,
    batchPending: 3,
    batchRunning: 1,
    batchSucceeded: 4,
    batchFailed: 0,
    batchDiscarded: 0
  });
  assert.deepEqual(run.actions, [{
    id: "open_view:ingest",
    type: "open_view",
    targetId: "ingest",
    label: "查看批量入库"
  }]);
});

test("batch ingest adapter keeps partial item failures non-blocking and observable", () => {
  const [run] = adaptBatchIngestRuns({
    batches: [{
      batchId: "batch_partial",
      updatedAt: "2026-07-31T09:00:00.000Z",
      metrics: {
        total: 3,
        succeeded: 2,
        failed: 0,
        discarded: 1
      }
    }]
  });

  assert.equal(run.state, "completed");
  assert.equal(run.outcome, "completed_with_errors");
  assert.equal(run.blocking, false);
  assert.match(run.message, /失败 0 项，自动丢弃 1 项/);
  assert.equal(run.metrics.batchDiscarded, 1);
  assert.equal(run.finishedAt, "2026-07-31T09:00:00.000Z");
});
