"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createPersistedJobService } = require("../storage/jobs/persisted-job-service.js");
const { createJobContext } = require("../storage/jobs/job-context.js");
const { createPipelineStageCheckpointService } = require("../shared/pipeline-stage-checkpoint-service.js");

function fixture(upsertJob) {
  const identity = value => value;
  const service = createPersistedJobService({
    persistedJobs: { upsertJob }, preparePersistedJobResult: async value => value,
    retainProgressEvents: identity, sanitizeJobError: identity, sanitizeProgressEvent: identity
  });
  const job = { id: "job", status: "running", checkpoint: { saved: true },
    controller: new AbortController(), leaseId: "lease", leaseExpiresAt: "2030-01-01T00:00:00Z" };
  const context = createJobContext({ jobId: job.id, job, controller: job.controller,
    persistJob: service.persistJob, mergeCheckpoint: (current, patch) => ({ ...current, ...patch }),
    retainProgressEvents: identity, sanitizeProgressEvent: identity });
  return { job, context, service };
}

test("running persistence requests a lease duration and adopts the confirmed database expiry", async () => {
  const confirmed = "2026-09-28T15:00:00.000Z";
  const { job, service } = fixture(async (record, options) => {
    assert.equal(options.leaseDurationMs, 15 * 60 * 1000);
    return { ...record, leaseExpiresAt: confirmed, version: 8 };
  });
  await service.persistJob(job, { persistenceKind: "heartbeat" });
  assert.equal(job.leaseExpiresAt, confirmed);
  assert.equal(job.version, 8);
});

test("heartbeat conflict retries metadata only and adopts the authoritative checkpoint", async () => {
  const writes = [];
  const { job, service } = fixture(async (record, options) => {
    writes.push({ record: structuredClone(record), options: { ...options } });
    if (writes.length === 1) return { ...record, conflict: true, version: 9,
      checkpoint: { saved: true, specializedArtifact: "retained" }, leaseId: record.leaseId,
      leaseExpiresAt: "2030-01-01T00:00:00Z" };
    return { ...record, version: 10, checkpoint: { saved: true, specializedArtifact: "retained" },
      leaseExpiresAt: "2030-01-01T00:15:00Z" };
  });
  await service.persistJob(job, { persistenceKind: "heartbeat" });
  assert.equal(writes.length, 2);
  assert.equal(writes[0].options.persistenceKind, "heartbeat");
  assert.equal(writes[1].record.version, 9);
  assert.deepEqual(job.checkpoint, { saved: true, specializedArtifact: "retained" });
});

test("checkpoint version conflict is not replayed over an authoritative stage artifact", async () => {
  let writes = 0;
  const { job, context } = fixture(async record => {
    writes += 1;
    return { ...record, conflict: true, version: 9, checkpoint: { specializedArtifact: "retained" },
      leaseId: record.leaseId, leaseExpiresAt: "2030-01-01T00:00:00Z" };
  });
  await assert.rejects(context.checkpoint({ generatedDraft: "new" }), /权威 checkpoint 已由并发写入推进/);
  assert.equal(writes, 1);
  assert.deepEqual(job.checkpoint, { saved: true });
  assert.equal(job.controller.signal.aborted, true);
});

test("job checkpoint serializes with heartbeat and progress without exposing pending data", async () => {
  let release;
  let began;
  const started = new Promise(resolve => { began = resolve; });
  const barrier = new Promise(resolve => { release = resolve; });
  const records = [];
  const { job, context, service } = fixture(async record => {
    records.push(structuredClone(record));
    if (records.length === 1) { began(); await barrier; }
    return { ...record, version: records.length };
  });
  const patch = { first: { draftId: "draft" } };
  const first = context.checkpoint(patch);
  patch.first.draftId = "caller mutation";
  await started;
  assert.deepEqual(job.checkpoint, { saved: true });
  assert.deepEqual(context.checkpointData, { saved: true });
  const heartbeat = service.persistJob(job, { status: "running", persistenceKind: "heartbeat" });
  context.reportProgress({ stage: "analysis" });
  const second = context.checkpoint({ second: true });
  assert.equal(records.length, 1);
  release();
  await Promise.all([first, heartbeat, second]);
  assert.equal(records.length, 4);
  assert.equal(records[1].checkpoint.first.draftId, "draft");
  assert.equal(records[2].checkpoint.first.draftId, "draft");
  assert.equal(records[3].checkpoint.second, true);
  assert.equal(records[3].checkpoint.first.draftId, "draft");
  context.checkpointData.first.draftId = "reader mutation";
  assert.equal(job.checkpoint.first.draftId, "draft");
});

test("job checkpoint returns an explicit acknowledgment to strict pipeline checkpoints", async () => {
  let version = 0;
  const { context } = fixture(async record => ({ ...record, version: ++version }));
  const checkpoint = createPipelineStageCheckpointService({
    context,
    requireConfirmation: true,
    namespace: "strictJobStage",
    taskId: "job",
    designVersion: "strict-job-v1",
    promptVersion: "strict-job-v1",
    stages: ["researched"]
  });

  const saved = await checkpoint.save("researched", { sourceCount: 2 });

  assert.equal(saved.stage, "researched");
  assert.equal(checkpoint.restore("researched").sourceCount, 2);
  assert.equal(context.checkpointData.strictJobStage.stage, "researched");
});

test("job checkpoint rejects a void repository response instead of claiming confirmation", async () => {
  const { job, context } = fixture(async () => undefined);

  await assert.rejects(context.checkpoint({ retained: true }), {
    code: "JOB_CHECKPOINT_PERSISTENCE_UNCONFIRMED"
  });
  assert.equal(job.controller.signal.aborted, true);
  assert.deepEqual(context.checkpointData, { saved: true });
});

test("rejected job checkpoint preserves confirmed data and rejects dependent queued writes", async () => {
  let fail = true;
  const records = [];
  const { job, context } = fixture(async record => {
    records.push(record);
    return fail ? { ok: false, error: "storage unavailable" } : record;
  });
  const result = await Promise.allSettled([
    context.checkpoint({ reserved: true }), context.checkpoint({ completed: true })
  ]);
  assert.equal(result.every(item => item.status === "rejected"), true);
  assert.equal(records.length, 1);
  assert.deepEqual(job.checkpoint, { saved: true });
  assert.deepEqual(context.checkpointData, { saved: true });
  fail = false;
  await context.checkpoint({ reserved: true });
  assert.deepEqual(job.checkpoint, { saved: true, reserved: true });
});

test("lost checkpoint response fences all old instance writes and leaves committed content intact", async () => {
  let stored;
  let writes = 0;
  const { job, context, service } = fixture(async record => {
    writes += 1;
    stored = structuredClone(record);
    throw new Error("response lost after commit");
  });
  await assert.rejects(context.checkpoint({ analysisResult: { draftId: "retained" } }), /response lost/);
  assert.equal(context.signal.aborted, true);
  assert.deepEqual(job.checkpoint, { saved: true });
  for (const patch of [{ status: "running", persistenceKind: "heartbeat" },
    { status: "running", persistenceKind: "progress" }, { status: "failed" }]) {
    assert.equal((await service.persistJob(job, patch)).conflict, true);
  }
  await assert.rejects(context.checkpoint({ nextStep: "publish" }), /response lost/);
  assert.equal(writes, 1);
  assert.equal(stored.checkpoint.analysisResult.draftId, "retained");
});
