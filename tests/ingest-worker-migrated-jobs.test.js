"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  isSupportedJob,
  runWorkerJob
} = require("../ingest/ingest-worker-job-runtime.js");

test("content worker executes migrated entry regeneration through shared job runtime", async () => {
  const job = { id: "job_1", type: "entry-regenerate", payload: { entryId: "entry_1" } };
  assert.equal(isSupportedJob(job), true);
  const result = await runWorkerJob({
    job,
    context: {},
    runtime: {
      entryWorkflowService: {
        regenerateEntryDraft: async () => ({ ok: true, autoApproved: false, draftId: "draft_1" })
      }
    }
  });
  assert.equal(result.draftId, "draft_1");
});

test("maintenance worker executes migrated wiki lint research through injected port", async () => {
  const calls = [];
  const job = { id: "job_2", type: "wiki-lint-research", payload: { findingId: "finding_1" } };
  assert.equal(isSupportedJob(job), true);
  const result = await runWorkerJob({
    job,
    context: { reportProgress() {} },
    runtime: {
      researchWikiLintFinding: async (...args) => { calls.push(args); return { ok: true, draftId: "draft_2" }; }
    }
  });
  assert.equal(result.draftId, "draft_2");
  assert.deepEqual(calls[0][0], job.payload);
});

test("maintenance worker executes publication effects through the entry workflow boundary", async () => {
  const calls = [];
  const job = {
    id: "job_publication_1",
    type: "entry-publication-effects",
    payload: { version: 1, entryId: "entry_1", effects: [] }
  };
  assert.equal(isSupportedJob(job), true);
  const result = await runWorkerJob({
    job,
    context: { checkpointData: {} },
    runtime: {
      entryWorkflowService: {
        runPublicationEffects: async (input) => {
          calls.push(input);
          return { ok: true };
        }
      }
    }
  });
  assert.equal(result.ok, true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].job, job);
});

test("content worker executes migrated meeting jobs through narrow resume ports", async () => {
  const calls = [];
  const runtime = {
    resumeMeetingPrepJob: async (job) => { calls.push(job.type); return { ok: true }; },
    resumeMeetingSumJob: async (job) => { calls.push(job.type); return { ok: true }; }
  };
  for (const type of ["meeting-prep", "meeting-sum"]) {
    const job = { id: `job_${type}`, type, payload: { originalMessageId: "message_1" } };
    assert.equal(isSupportedJob(job), true);
    assert.equal((await runWorkerJob({ job, context: {}, runtime })).ok, true);
  }
  assert.deepEqual(calls, ["meeting-prep", "meeting-sum"]);
});
