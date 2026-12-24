"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createCandidatePublishActionService } = require("../us-company/candidate-publish-action-service.js");

test("US publish action persists its checkpoint before creating a native company", async () => {
  const calls = [];
  const service = createCandidatePublishActionService({
    findGeneratedEntryForCandidate: async () => null,
    persistCandidatePublishCheckpoint: async (candidate, options) => {
      calls.push(["checkpoint", candidate.publishCheckpoint.status, options.expectedRevision]);
      return { ok: true, candidate: { ...candidate, workflowRevision: options.expectedRevision + 1 } };
    },
    publishCandidateNatively: async (candidate) => {
      calls.push(["publish", candidate.publishCheckpoint.status]);
      return { ok: true, companyId: "us_action" };
    },
    updateExistingCompanyFromCandidate: async () => ({ ok: true })
  });

  const result = await service.publish({
    id: "candidate_action",
    nameEn: "Action AI",
    workflowRevision: 2
  }, {
    actor: "test",
    now: "2026-08-20T00:00:00.000Z",
    config: { maxPublishAttempts: "2" }
  });

  assert.deepEqual(calls, [
    ["checkpoint", "running", 2],
    ["publish", "running"],
    ["checkpoint", "completed", 3]
  ]);
  assert.equal(result.patch.publishedUsCompanyId, "us_action");
  assert.equal(result.patch.workflowRevision, 4);
  assert.equal(result.created, 1);
});

test("US publish action fails closed when checkpoint persistence is rejected", async () => {
  let publishCalls = 0;
  const service = createCandidatePublishActionService({
    findGeneratedEntryForCandidate: async () => null,
    persistCandidatePublishCheckpoint: async () => ({ ok: false, error: "stale revision" }),
    publishCandidateNatively: async () => {
      publishCalls += 1;
      return { ok: true, companyId: "must_not_publish" };
    },
    updateExistingCompanyFromCandidate: async () => ({ ok: true })
  });

  const result = await service.publish({ id: "candidate_stale" }, {
    now: "2026-08-20T00:00:00.000Z",
    config: {}
  });

  assert.equal(result.skipped, true);
  assert.equal(publishCalls, 0);
});

test("US publish action persists a failed checkpoint before returning", async () => {
  const checkpoints = [];
  const service = createCandidatePublishActionService({
    findGeneratedEntryForCandidate: async () => null,
    persistCandidatePublishCheckpoint: async (candidate, options) => {
      checkpoints.push([candidate.publishCheckpoint.status, options.expectedRevision]);
      return { ok: true, candidate: { ...candidate, workflowRevision: options.expectedRevision + 1 } };
    },
    publishCandidateNatively: async () => {
      throw new Error("complex profile timeout");
    }
  });

  const result = await service.publish({ id: "candidate_timeout" }, {
    now: "2026-08-20T00:00:00.000Z",
    config: { maxPublishAttempts: "2" }
  });

  assert.deepEqual(checkpoints, [["running", 0], ["failed", 1]]);
  assert.equal(result.patch.ingestStatus, "failed");
  assert.equal(result.patch.workflowRevision, 2);
  assert.match(result.patch.ingestError, /complex profile timeout/);
});

test("US publish action keeps the durable running checkpoint when terminal persistence fails", async () => {
  let checkpointCalls = 0;
  const service = createCandidatePublishActionService({
    findGeneratedEntryForCandidate: async () => null,
    persistCandidatePublishCheckpoint: async (candidate, options) => {
      checkpointCalls += 1;
      if (checkpointCalls > 1) return { ok: false, error: "database unavailable" };
      return { ok: true, candidate: { ...candidate, workflowRevision: options.expectedRevision + 1 } };
    },
    publishCandidateNatively: async () => ({ ok: true, companyId: "us_pending_checkpoint" })
  });

  const result = await service.publish({ id: "candidate_pending" }, {
    now: "2026-08-20T00:00:00.000Z",
    config: {}
  });

  assert.equal(result.checkpointPending, true);
  assert.equal(result.patch.ingestStatus, "running");
  assert.equal(result.patch.workflowRevision, 1);
  assert.equal(result.created, 1);
});

test("US publish action timestamps failure and retry from the actual terminal transition", async () => {
  const timestamps = ["2026-08-20T00:00:00.000Z", "2026-08-20T00:10:00.000Z"];
  const checkpoints = [];
  const service = createCandidatePublishActionService({
    clock: () => timestamps.shift(),
    findGeneratedEntryForCandidate: async () => null,
    persistCandidatePublishCheckpoint: async (candidate, options) => {
      checkpoints.push(candidate);
      return { ok: true, candidate: { ...candidate, workflowRevision: options.expectedRevision + 1 } };
    },
    publishCandidateNatively: async () => {
      throw new Error("complex profile timeout");
    }
  });

  const result = await service.publish({ id: "candidate_actual_time" }, {
    config: { maxPublishAttempts: "2", publishRetryDelaySeconds: "1800" }
  });

  assert.equal(checkpoints[0].ingestStartedAt, "2026-08-20T00:00:00.000Z");
  assert.equal(checkpoints[1].publishCheckpoint.failedAt, "2026-08-20T00:10:00.000Z");
  assert.equal(result.patch.updatedAt, "2026-08-20T00:10:00.000Z");
  assert.equal(result.patch.ingestNextRetryAt, "2026-08-20T00:40:00.000Z");
});
