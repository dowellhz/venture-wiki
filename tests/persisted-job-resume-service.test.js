"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createPersistedJobResumeService } = require("../storage/jobs/persisted-job-resume-service.js");

test("persisted job resume service fails when a claim leaves the candidate unchanged", async () => {
  const candidate = {
    id: "job_unchanged",
    type: "industry-prospectus-analysis",
    status: "queued",
    version: 0
  };
  const service = createPersistedJobResumeService({
    id: () => "lease_test",
    activeJobs: new Map(),
    completedJobs: new Map(),
    persistedJobs: {
      claimJob: async () => null,
      findJob: async () => candidate,
      writeJobs: async () => {}
    },
    cleanupCompletedJobs: () => {},
    startBackgroundJob: () => {},
    persistJob: async () => {},
    safeReadRunnableState: async () => ({ jobs: [candidate] }),
    sanitizeJobError: String,
    demoteDeferredRunningJobs: () => [],
    normalizeOptionalPositiveNumber: () => null,
    normalizePersistedRunningJobs: (state) => ({ jobs: state.jobs, staleJobs: [] }),
    prioritizePersistedJobs: (jobs) => jobs,
    defaultJobLeaseMs: 60_000
  });

  await assert.rejects(
    service.resumePersistedJobs(() => async () => ({ ok: true }), {
      types: ["industry-prospectus-analysis"],
      nowMs: Date.parse("2026-07-23T08:00:00.000Z")
    }),
    /JOB_CLAIM_NO_TRANSITION.*job_unchanged/
  );
});

test("persisted job resume binds claim identity and starts from the authoritative claimed snapshot", async () => {
  const candidate = { id: "job_authoritative", type: "ingest-materials", status: "queued", version: 4,
    payload: { source: "candidate" }, checkpoint: { step: "candidate" } };
  const claimed = { ...candidate, status: "running", version: 5, payload: { source: "authoritative" },
    checkpoint: { step: "authoritative" }, leaseExpiresAt: "2026-09-30T12:00:00.000Z" };
  let claimOptions;
  let started;
  const service = createPersistedJobResumeService({
    id: () => "lease_authoritative",
    activeJobs: new Map(), completedJobs: new Map(),
    persistedJobs: { claimJob: async (_id, options) => { claimOptions = options; return claimed; },
      writeJobs: async () => {} },
    cleanupCompletedJobs: () => {},
    startBackgroundJob: (id, handler, metadata) => { started = { id, handler, metadata }; },
    persistJob: async () => {}, safeReadRunnableState: async () => ({ jobs: [candidate] }),
    sanitizeJobError: String, demoteDeferredRunningJobs: () => [],
    normalizeOptionalPositiveNumber: () => null,
    normalizePersistedRunningJobs: state => ({ jobs: state.jobs, staleJobs: [] }),
    prioritizePersistedJobs: jobs => jobs, defaultJobLeaseMs: 60_000
  });
  const seen = [];
  const result = await service.resumePersistedJobs(job => {
    seen.push(job);
    return async () => ({ ok: true });
  });
  assert.deepEqual(claimOptions, { expectedVersion: 4, expectedType: candidate.type,
    expectedPayload: candidate.payload, leaseId: "lease_authoritative", leaseDurationMs: 60_000 });
  assert.deepEqual(seen, [candidate, claimed]);
  assert.equal(started.id, claimed.id);
  assert.equal(started.metadata.type, claimed.type);
  assert.equal(started.metadata.payload, claimed.payload);
  assert.equal(started.metadata.checkpoint, claimed.checkpoint);
  assert.deepEqual(result.resumed, [claimed.id]);
});
