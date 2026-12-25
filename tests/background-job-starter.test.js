"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createBackgroundJobStarter } = require("../storage/jobs/background-job-starter.js");

const flush = () => new Promise((resolve) => setImmediate(resolve));

function createFixture() {
  const activeJobs = new Map();
  const completedJobs = new Map();
  const persisted = [];
  const audited = [];
  const deps = {
    activeJobs, completedJobs,
    cleanupCompletedJobs() {}, id: () => "generated-job",
    buildResumeProgressEvent: () => ({ phase: "resumed" }),
    mergeCheckpoint: (current, next) => ({ ...current, ...next }),
    persistJob: async (job, patch) => persisted.push({ id: job.id, patch }),
    retainProgressEvents: (events) => events.slice(-2),
    sanitizeProgressEvent: (event) => event,
    sanitizeJobError: (error) => `safe:${error}`,
    sanitizeJobResult: (result) => result,
    audit: { record: async (type, detail) => audited.push({ type, detail }) }
  };
  return { deps, activeJobs, completedJobs, persisted, audited };
}

test("background job starter rejects duplicate execution and completes successful tasks", async () => {
  const fixture = createFixture();
  fixture.completedJobs.set("existing", { status: "completed" });
  const start = createBackgroundJobStarter(fixture.deps);
  assert.deepEqual(start("existing", async () => null), {
    ok: true, accepted: true, duplicate: true, jobId: "existing", status: "completed"
  });

  assert.equal(start("job-1", async () => ({ ok: true, value: 2 })).status, "running");
  await flush();
  await flush();
  assert.equal(fixture.activeJobs.has("job-1"), false);
  assert.equal(fixture.completedJobs.get("job-1").status, "completed");
  assert.equal(fixture.completedJobs.get("job-1").ok, true);
});

test("background job starter persists an independent heartbeat until the task finishes", async () => {
  const fixture = createFixture();
  let heartbeatTick;
  let timerCleared = false;
  let timerUnrefed = false;
  let finishTask;
  fixture.deps.jobHeartbeatIntervalMs = 30_000;
  fixture.deps.setHeartbeatTimer = (callback, intervalMs) => {
    assert.equal(intervalMs, 30_000);
    heartbeatTick = callback;
    return { unref: () => { timerUnrefed = true; } };
  };
  fixture.deps.clearHeartbeatTimer = () => { timerCleared = true; };
  const start = createBackgroundJobStarter(fixture.deps);

  start("heartbeat-job", () => new Promise((resolve) => { finishTask = resolve; }));
  await flush();
  heartbeatTick();
  await flush();
  await flush();

  assert.equal(timerUnrefed, true);
  assert.equal(fixture.persisted.some(({ patch }) => patch.persistenceKind === "heartbeat"), true);
  finishTask({ ok: true });
  await flush();
  await flush();
  assert.equal(timerCleared, true);
  assert.equal(fixture.completedJobs.get("heartbeat-job").status, "completed");
});

test("background job starter records result failures, thrown failures and cancellation", async () => {
  const fixture = createFixture();
  const start = createBackgroundJobStarter(fixture.deps);
  start("result-failure", async () => ({ ok: false, error: "bad result" }), { resumed: true });
  start("throw-failure", async () => { throw new Error("boom"); });
  const abortError = new Error("aborted");
  abortError.name = "AbortError";
  start("cancelled", async () => { throw abortError; });
  await flush();
  await flush();
  assert.equal(fixture.completedJobs.get("result-failure").error, "safe:bad result");
  assert.equal(fixture.completedJobs.get("throw-failure").error, "safe:boom");
  assert.equal(fixture.completedJobs.get("cancelled").cancelled, true);
  assert.deepEqual(fixture.audited.map(({ type }) => type).sort(), ["job.cancelled", "job.failed", "job.failed"]);
});

test("background job starter retries terminal persistence without rerunning the task", { timeout: 5000 }, async () => {
  const terminal = Promise.withResolvers();
  const fixture = createFixture();
  let persistenceAttempts = 0;
  let taskRuns = 0;
  fixture.deps.persistJob = async (_job, patch) => {
    if (!["completed", "failed", "cancelled"].includes(patch.status)) return;
    persistenceAttempts += 1;
    if (persistenceAttempts < 3) throw new Error("temporary postgres failure");
    terminal.resolve();
  };
  const start = createBackgroundJobStarter(fixture.deps);

  start("terminal-retry", async () => {
    taskRuns += 1;
    return { ok: true, status: "draft", draftId: "draft_1" };
  });

  await terminal.promise;
  await flush();
  assert.equal(taskRuns, 1);
  assert.equal(persistenceAttempts, 3);
  assert.equal(fixture.completedJobs.get("terminal-retry").status, "completed");
  assert.equal(fixture.activeJobs.has("terminal-retry"), false);
  assert.equal(fixture.audited.some(({ type }) => type === "job.terminal_persistence_failed"), false);
});

test("background job remains active until its terminal state is durably persisted", async () => {
  const fixture = createFixture();
  let releaseTerminal;
  const terminalGate = new Promise((resolve) => { releaseTerminal = resolve; });
  fixture.deps.persistJob = async (_job, patch) => {
    if (patch.status === "completed") await terminalGate;
  };
  const start = createBackgroundJobStarter(fixture.deps);

  start("terminal-window", async () => ({ ok: true }));
  await flush();
  await flush();

  assert.equal(fixture.activeJobs.has("terminal-window"), true);
  assert.equal(fixture.completedJobs.has("terminal-window"), false);
  releaseTerminal();
  await flush();
  await flush();
  assert.equal(fixture.activeJobs.has("terminal-window"), false);
  assert.equal(fixture.completedJobs.get("terminal-window").status, "completed");
});

test("background prospectus draft exposes a draft_blocked outcome", async () => {
  const fixture = createFixture();
  const start = createBackgroundJobStarter(fixture.deps);

  start("prospectus-draft", async () => ({ ok: true, status: "draft", draftId: "draft_1" }), {
    type: "industry-prospectus-analysis"
  });
  await flush();
  await flush();

  assert.equal(fixture.completedJobs.get("prospectus-draft").status, "completed");
  assert.equal(fixture.completedJobs.get("prospectus-draft").outcome, "draft_blocked");
  const terminalWrite = fixture.persisted.find(({ patch }) => patch.status === "completed");
  assert.equal(terminalWrite.patch.outcome, "draft_blocked");
});

test("background prospectus publication failure retains its distinct outcome", async () => {
  const fixture = createFixture();
  const start = createBackgroundJobStarter(fixture.deps);

  start("prospectus-publish-failed", async () => ({
    ok: false,
    status: "draft",
    outcome: "publish_failed",
    draftId: "draft_1",
    retainedContent: true,
    retryable: true,
    error: "approval unavailable"
  }), {
    type: "industry-prospectus-analysis"
  });
  await flush();
  await flush();

  assert.equal(fixture.completedJobs.get("prospectus-publish-failed").status, "failed");
  assert.equal(fixture.completedJobs.get("prospectus-publish-failed").outcome, "publish_failed");
  assert.equal(fixture.completedJobs.get("prospectus-publish-failed").result.retainedContent, true);
});

test("background task cannot begin before initial ownership persistence settles", async () => {
  const fixture = createFixture();
  let resolveInitial;
  let taskRuns = 0;
  fixture.deps.persistJob = async (_job, patch) => {
    if (patch.status === "running") return new Promise(resolve => { resolveInitial = resolve; });
  };
  createBackgroundJobStarter(fixture.deps)("pending-owner", async () => { taskRuns += 1; return { ok: true }; });
  await flush();
  assert.equal(taskRuns, 0);
  resolveInitial({ conflict: true });
  await flush();
  await flush();
  assert.equal(taskRuns, 0);
  assert.equal(fixture.completedJobs.get("pending-owner").status, "failed");
});

test("initial persistence failure cannot start external work", async () => {
  const fixture = createFixture();
  let taskRuns = 0;
  fixture.deps.persistJob = async (_job, patch) => {
    if (patch.status === "running") throw new Error("initial write unavailable");
  };
  createBackgroundJobStarter(fixture.deps)("unpersisted", async () => { taskRuns += 1; });
  await flush();
  await flush();
  assert.equal(taskRuns, 0);
  assert.equal(fixture.activeJobs.has("unpersisted"), false);
});

test("heartbeat takeover aborts the old worker and rejected terminal write cannot shadow the owner", async () => {
  const fixture = createFixture();
  let heartbeatTick;
  let context;
  let finish;
  let cleared = 0;
  fixture.deps.setHeartbeatTimer = callback => { heartbeatTick = callback; return { unref() {} }; };
  fixture.deps.clearHeartbeatTimer = () => { cleared += 1; };
  fixture.deps.persistJob = async (_job, patch) => patch.persistenceKind === "heartbeat" || patch.status === "completed"
    ? { conflict: true, leaseId: "new", status: "running", version: 8 }
    : { version: 1 };
  createBackgroundJobStarter(fixture.deps)("takeover", ctx => {
    context = ctx;
    return new Promise(resolve => { finish = resolve; });
  }, { leaseId: "old" });
  await flush();
  heartbeatTick();
  await flush();
  assert.equal(context.signal.aborted, true);
  assert.equal(context.signal.reason.code, "JOB_EXECUTION_LEASE_LOST");
  assert.equal(cleared, 1);
  finish({ ok: true, draftId: "retained-late" });
  await flush();
  await flush();
  assert.equal(fixture.completedJobs.has("takeover"), false);
  assert.equal(fixture.activeJobs.has("takeover"), false);
  assert.ok(fixture.audited.some(event => event.type === "job.execution_ownership_lost"));
  assert.ok(fixture.audited.some(event => event.type === "job.terminal_write_conflict"));
});
