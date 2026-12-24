"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  SOURCE_VECTOR_CLEANUP_JOB_TYPE,
  buildSourceVectorCleanupJob,
  runSourceVectorCleanupJob
} = require("../entry/source-vector-cleanup-job.js");

test("source vector cleanup job is stable for one unlink operation", () => {
  const job = buildSourceVectorCleanupJob({
    sourceId: "source / 中文",
    requestedAt: "2026-07-21T12:00:00.000Z"
  });
  assert.equal(job.type, SOURCE_VECTOR_CLEANUP_JOB_TYPE);
  assert.equal(job.status, "queued");
  assert.equal(job.payload.sourceId, "source / 中文");
  assert.match(job.id, /^job_source_vector_cleanup_source_/);
});

test("source vector cleanup jobs remain unique at the same timestamp", () => {
  const input = { sourceId: "source_1", requestedAt: "2026-07-21T12:00:00.000Z" };
  assert.notEqual(buildSourceVectorCleanupJob(input).id, buildSourceVectorCleanupJob(input).id);
});

test("source vector cleanup job delegates to conditional deletion", async () => {
  const calls = [];
  const result = await runSourceVectorCleanupJob({
    job: { payload: { sourceId: "source_1" } },
    vectorStore: {
      deleteBySourceIdIfUnreferenced: async (sourceId) => {
        calls.push(sourceId);
        return { ok: true, deletedDocuments: 2 };
      }
    }
  });
  assert.deepEqual(calls, ["source_1"]);
  assert.equal(result.deletedDocuments, 2);
});

test("source vector cleanup retries transient failures", async () => {
  let attempts = 0;
  const result = await runSourceVectorCleanupJob({
    job: { payload: { sourceId: "source_1" } },
    vectorStore: {
      deleteBySourceIdIfUnreferenced: async () => {
        attempts += 1;
        if (attempts < 3) return { ok: false, error: "database busy" };
        return { ok: true, deletedDocuments: 1 };
      }
    },
    retrySleep: async () => {}
  });
  assert.equal(attempts, 3);
  assert.equal(result.deletedDocuments, 1);
});
