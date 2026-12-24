"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMonthlyFinancingReportPipeline
} = require("../financing-trends/monthly-financing-report-pipeline.js");

function createCheckpointStore() {
  let checkpoint = null;
  let leaseId = "";
  let claimCalls = 0;
  return {
    readPipelineCheckpoint: async () => checkpoint,
    claimPipelineCheckpoint: async (_taskId, initial, meta) => {
      claimCalls += 1;
      if (leaseId && leaseId !== meta.leaseId) return null;
      leaseId = meta.leaseId;
      checkpoint ||= structuredClone(initial);
      return { ok: true, checkpoint };
    },
    writePipelineCheckpoint: async (_taskId, next, meta) => {
      if (meta.leaseId !== leaseId) return { ok: false, conflict: true };
      checkpoint = structuredClone(next);
      return { ok: true, checkpoint };
    },
    releasePipelineCheckpoint: async (_taskId, meta) => {
      if (meta.leaseId !== leaseId) return false;
      leaseId = "";
      return true;
    },
    snapshot: () => structuredClone(checkpoint),
    claimCalls: () => claimCalls
  };
}

test("monthly pipeline lost lease stops downstream work and never overwrites the new owner", async () => {
  let writes = 0;
  let releases = 0;
  const store = createCheckpointStore();
  store.writePipelineCheckpoint = async () => { writes += 1; return { ok: false, conflict: true }; };
  store.releasePipelineCheckpoint = async () => { releases += 1; };
  const pipeline = createMonthlyFinancingReportPipeline({
    checkpointStore: store, taskId: "lost", inputRevision: "v1",
    steps: [
      { name: "draft", run: async () => ({ text: "retained in result" }) },
      { name: "publish", run: async () => assert.fail("must not publish after losing lease") }
    ]
  });
  const result = await pipeline.run();
  assert.equal(result.ok, false);
  assert.equal(result.code, "conflict");
  assert.deepEqual(result.checkpoint.completedStages, []);
  assert.equal(result.artifacts.draft.text, "retained in result");
  assert.equal(writes, 1);
  assert.equal(releases, 0);
});

test("monthly pipeline reports failure-checkpoint outages without losing original error or artifacts", async () => {
  const store = createCheckpointStore();
  const write = store.writePipelineCheckpoint;
  store.writePipelineCheckpoint = async (id, snapshot, meta) => {
    if (snapshot.stage === "failed") throw new Error("checkpoint storage down");
    return write(id, snapshot, meta);
  };
  const result = await createMonthlyFinancingReportPipeline({
    checkpointStore: store, taskId: "failure-write", inputRevision: "v1",
    steps: [
      { name: "draft", run: async () => ({ text: "body" }) },
      { name: "audit", run: async () => { throw new Error("audit unavailable"); } }
    ]
  }).run();
  assert.equal(result.ok, false);
  assert.match(result.error, /audit unavailable/);
  assert.match(result.checkpointError, /checkpoint storage down/);
  assert.deepEqual(result.checkpoint.completedStages, ["draft"]);
  assert.equal(result.artifacts.draft.text, "body");
});

test("monthly pipeline retains its completed checkpoint when lease release fails", async () => {
  const store = createCheckpointStore();
  store.releasePipelineCheckpoint = async () => { throw new Error("release unavailable"); };
  const result = await createMonthlyFinancingReportPipeline({
    checkpointStore: store, taskId: "release-failure", inputRevision: "v1",
    steps: [{ name: "report", run: async () => ({ text: "completed report" }) }]
  }).run();
  assert.equal(result.ok, false);
  assert.match(result.error, /release unavailable/);
  assert.equal(store.snapshot().stage, "report");
  assert.deepEqual(store.snapshot().completedStages, ["report"]);
  assert.equal(result.artifacts.report.text, "completed report");
});

test("monthly financing pipeline checkpoints stages and restores completed work", async () => {
  const store = createCheckpointStore();
  const calls = [];
  const steps = [
    { name: "collect", run: async () => { calls.push("collect"); return { events: [1] }; } },
    { name: "digest", run: async ({ artifacts }) => { calls.push("digest"); return { count: artifacts.collect.events.length }; } }
  ];
  const options = {
    checkpointStore: store,
    taskId: "monthly:test",
    inputRevision: "input:v1",
    steps,
    createLeaseId: () => "lease_one"
  };
  const first = await createMonthlyFinancingReportPipeline(options).run();
  assert.equal(first.ok, true);
  assert.deepEqual(calls, ["collect", "digest"]);
  assert.deepEqual(store.snapshot().completedStages, ["collect", "digest"]);

  calls.length = 0;
  const resumed = await createMonthlyFinancingReportPipeline(options).run();
  assert.equal(resumed.ok, true);
  assert.deepEqual(calls, []);
  assert.equal(resumed.artifacts.digest.count, 1);
  assert.equal(resumed.reused, true);
  assert.equal(store.claimCalls(), 1);
});

test("monthly financing pipeline retains the best artifacts after a bounded failure", async () => {
  const store = createCheckpointStore();
  const pipeline = createMonthlyFinancingReportPipeline({
    checkpointStore: store,
    taskId: "monthly:failure",
    inputRevision: "input:v1",
    createLeaseId: () => "lease_failure",
    steps: [
      { name: "collect", run: async () => ({ eventsPath: "events.json" }) },
      { name: "research", run: async () => { throw new Error("model unavailable"); } }
    ]
  });
  const result = await pipeline.run();
  assert.equal(result.ok, false);
  assert.equal(result.retryable, true);
  assert.equal(result.artifacts.collect.eventsPath, "events.json");
  assert.equal(store.snapshot().nextStep, "research");
  assert.match(store.snapshot().failureReason, /model unavailable/);
});

test("monthly financing pipeline stops after the configured retry budget", async () => {
  const store = createCheckpointStore();
  let attempts = 0;
  const options = {
    checkpointStore: store,
    taskId: "monthly:budget",
    inputRevision: "input:v1",
    budget: { maxStageAttempts: 2 },
    createLeaseId: () => `lease_${attempts}`,
    steps: [{
      name: "research",
      run: async () => {
        attempts += 1;
        throw new Error("still unavailable");
      }
    }]
  };
  assert.equal((await createMonthlyFinancingReportPipeline(options).run()).retryable, true);
  assert.equal((await createMonthlyFinancingReportPipeline(options).run()).retryable, true);
  const exhausted = await createMonthlyFinancingReportPipeline(options).run();
  assert.equal(exhausted.ok, false);
  assert.equal(exhausted.code, "retry_budget_exhausted");
  assert.equal(exhausted.retryable, false);
  assert.equal(attempts, 2);
  assert.equal(store.claimCalls(), 2);
});

test("monthly financing pipeline checkpoints cancellation and does not run downstream stages", async () => {
  const store = createCheckpointStore();
  const controller = new AbortController();
  const result = await createMonthlyFinancingReportPipeline({
    checkpointStore: store,
    taskId: "monthly:cancelled",
    inputRevision: "input:v1",
    signal: controller.signal,
    steps: [
      {
        name: "collect",
        run: async () => {
          controller.abort(new Error("worker shutdown"));
          return { eventsPath: "events.json" };
        }
      },
      { name: "publish", run: async () => assert.fail("cancelled pipeline must not publish") }
    ]
  }).run();

  assert.equal(result.ok, false);
  assert.equal(result.code, "cancelled");
  assert.equal(result.retryable, false);
  assert.equal(result.artifacts.collect.eventsPath, "events.json");
  assert.match(store.snapshot().failureReason, /worker shutdown/);
});
