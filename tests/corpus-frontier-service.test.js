"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  CORPUS_FRONTIER_CURSOR_KEY,
  buildCorpusFrontierJobId,
  createCorpusFrontierService
} = require("../quality/corpus-frontier-service.js");
const { createCorpusFrontierScheduler } = require("../quality/corpus-frontier-scheduler.js");

function buildChanges() {
  return [
    {
      changedAt: "2026-08-01T00:00:01.000Z",
      changeType: "entry",
      changeId: "entry_1",
      entryId: "entry_1",
      entryTitle: "测试公司",
      revision: "hash_1"
    },
    {
      changedAt: "2026-08-01T00:00:02.000Z",
      changeType: "source",
      changeId: "source_1",
      entryId: "entry_1",
      entryTitle: "测试公司",
      revision: "hash_1:source_hash_1"
    }
  ];
}

test("corpus frontier enqueues deterministic lint jobs and advances its cursor", async () => {
  const changes = buildChanges();
  const jobs = [];
  const cursorWrites = [];
  const service = createCorpusFrontierService({
    repository: {
      readCorpusFrontierCursor: async (key) => {
        assert.equal(key, CORPUS_FRONTIER_CURSOR_KEY);
        return {};
      },
      readCorpusFrontierBatch: async ({ cursor, limit }) => {
        assert.equal(cursor.changedAt, "1970-01-01T00:00:00.000Z");
        assert.equal(limit, 25);
        return { ok: true, changes };
      },
      writeCorpusFrontierCursor: async (key, value) => {
        cursorWrites.push([key, value]);
        return { ok: true };
      }
    },
    enqueuePersistedJob: async (jobId, metadata) => {
      jobs.push([jobId, metadata]);
      return { ok: true, queued: true };
    }
  });

  const result = await service.scanNextBatch();

  assert.equal(result.ok, true);
  assert.equal(result.queued, 1);
  assert.equal(result.coalesced, 1);
  assert.equal(jobs[0][1].type, "wiki-lint");
  assert.equal(jobs[0][1].payload.corpusChange.type, "source");
  assert.equal(jobs[0][0], buildCorpusFrontierJobId(changes[1]));
  assert.deepEqual(cursorWrites[0][1], {
    changedAt: changes[1].changedAt,
    changeType: "source",
    changeId: "source_1",
    entryId: "entry_1"
  });
});

test("corpus frontier retains its cursor after a queue failure", async () => {
  let writes = 0;
  const changes = [
    buildChanges()[0],
    {
      ...buildChanges()[1],
      entryId: "entry_2",
      entryTitle: "另一家公司"
    }
  ];
  const service = createCorpusFrontierService({
    repository: {
      readCorpusFrontierCursor: async () => ({ changedAt: "2026-07-31T00:00:00.000Z" }),
      readCorpusFrontierBatch: async () => ({ ok: true, changes }),
      writeCorpusFrontierCursor: async () => { writes += 1; return { ok: true }; }
    },
    enqueuePersistedJob: async (_jobId, metadata) => (
      metadata.payload.corpusChange.type === "source"
        ? { ok: false, error: "queue down" }
        : { ok: true }
    )
  });

  const result = await service.scanNextBatch();

  assert.equal(result.ok, false);
  assert.equal(result.cursorRetained, true);
  assert.equal(result.queued, 1);
  assert.equal(writes, 0);
});

test("corpus frontier counts duplicate jobs as successful idempotent work", async () => {
  const writes = [];
  const service = createCorpusFrontierService({
    repository: {
      readCorpusFrontierCursor: async () => ({}),
      readCorpusFrontierBatch: async () => ({ ok: true, changes: [buildChanges()[0]] }),
      writeCorpusFrontierCursor: async (_key, cursor) => { writes.push(cursor); return { ok: true }; }
    },
    enqueuePersistedJob: async () => ({ ok: true, duplicate: true })
  });
  const result = await service.scanNextBatch();
  assert.equal(result.duplicates, 1);
  assert.equal(result.queued, 0);
  assert.equal(writes.length, 1);
});

test("corpus frontier scheduler is interval bounded", async () => {
  let current = 1000;
  let scans = 0;
  const scheduler = createCorpusFrontierScheduler({
    frontierService: { scanNextBatch: async () => { scans += 1; return { ok: true, status: "idle" }; } },
    intervalMs: 5000,
    nowMs: () => current
  });

  await scheduler.runIfDue();
  await scheduler.runIfDue();
  current = 6000;
  await scheduler.runIfDue();
  assert.equal(scans, 2);
});
