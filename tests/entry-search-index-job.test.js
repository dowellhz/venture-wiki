"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  ENTRY_SEARCH_INDEX_JOB_TYPE,
  enqueueEntrySearchIndexJob,
  prepareEntrySearchIndexJob,
  runEntrySearchIndexJob
} = require("../entry/entry-search-index-job.js");

test("entry search index job uses content revision in its stable job ID", () => {
  const first = prepareEntrySearchIndexJob({
    entry: { id: "entry_1", title: "旧标题", type: "公司" },
    now: () => "2026-07-20T00:00:00.000Z"
  });
  const second = prepareEntrySearchIndexJob({
    entry: { id: "entry_1", title: "新标题", type: "公司" },
    now: () => "2026-07-20T00:01:00.000Z"
  });

  assert.equal(first.type, ENTRY_SEARCH_INDEX_JOB_TYPE);
  assert.notEqual(first.jobId, second.jobId);
  assert.equal(first.payload.entryId, "entry_1");
});

test("entry search index job delegates queueing and execution through injected services", async () => {
  const queued = [];
  const indexed = [];
  const completed = [];
  const job = prepareEntrySearchIndexJob({
    entry: { id: "entry_1", title: "蓝海智能", type: "公司" }
  });

  const enqueueResult = await enqueueEntrySearchIndexJob(job, {
    enqueuePersistedJob: async (jobId, metadata) => {
      queued.push({ jobId, metadata });
      return { ok: true, queued: true };
    }
  });
  const runResult = await runEntrySearchIndexJob({
    job,
    entrySearchIndexService: {
      indexEntry: async (payload) => {
        indexed.push(payload);
        return { ok: true, entryId: payload.entryId };
      }
    },
    completionService: {
      afterIndex: async (payload) => {
        completed.push(payload);
        return { ok: true, task: { id: "relation_task_1" } };
      }
    },
    context: { actor: "test" }
  });

  assert.equal(enqueueResult.ok, true);
  assert.equal(queued[0].metadata.type, ENTRY_SEARCH_INDEX_JOB_TYPE);
  assert.equal(runResult.ok, true);
  assert.equal(indexed[0].entryId, "entry_1");
  assert.equal(indexed[0].context.actor, "test");
  assert.equal(completed[0].entryId, "entry_1");
  assert.equal(runResult.contentConnections.task.id, "relation_task_1");
});

test("entry search index job does not complete connections after indexing fails", async () => {
  let completed = false;
  const result = await runEntrySearchIndexJob({
    job: { payload: { entryId: "entry_1" } },
    entrySearchIndexService: {
      indexEntry: async () => ({ ok: false, error: "embedding unavailable" })
    },
    completionService: {
      afterIndex: async () => {
        completed = true;
        return { ok: true };
      }
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, "embedding unavailable");
  assert.equal(completed, false);
});

test("entry search index job retries when connection enqueue fails after indexing", async () => {
  const result = await runEntrySearchIndexJob({
    job: { payload: { entryId: "entry_1" } },
    entrySearchIndexService: {
      indexEntry: async () => ({ ok: true, entryId: "entry_1", method: "structured" })
    },
    completionService: {
      afterIndex: async () => ({ ok: false, error: "relation queue unavailable" })
    }
  });

  assert.equal(result.ok, false);
  assert.equal(result.indexed, true);
  assert.equal(result.indexResult.method, "structured");
});
