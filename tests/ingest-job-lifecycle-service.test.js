const assert = require("node:assert/strict");
const test = require("node:test");

const { createIngestJobLifecycleService } = require("../ingest/job-lifecycle-service.js");

test("ingest job lifecycle marks successful jobs completed", async () => {
  const store = createMemoryJobStore();
  const lifecycle = createIngestJobLifecycleService({
    id: (prefix) => `${prefix}_1`,
    appendAuditEvent: async () => {},
    jobStore: store
  });

  lifecycle.run("job_success", async (context) => {
    context.reportProgress({ stage: "ingest", status: "running", message: "处理中" });
    return { ok: true, entryId: "entry_success" };
  }, { type: "ingest-materials", payload: { companyName: "成功公司" } });

  const job = await waitForJob(store, "job_success", "completed");
  assert.equal(job.status, "completed");
  assert.equal(job.result.entryId, "entry_success");
  assert.ok(job.heartbeatAt);
  assert.equal(job.progress.stage, "ingest");
});

test("ingest job lifecycle supports retrying a failed queued job", async () => {
  const store = createMemoryJobStore();
  const lifecycle = createIngestJobLifecycleService({
    id: (prefix) => `${prefix}_1`,
    appendAuditEvent: async () => {},
    jobStore: store
  });

  lifecycle.run("job_retry", async () => {
    throw new Error("temporary failure");
  }, { type: "ingest-materials", payload: { companyName: "重试公司" } });
  const failed = await waitForJob(store, "job_retry", "failed");
  assert.match(failed.error, /temporary failure/);

  await store.upsertJob({ ...failed, status: "queued", error: "", completedAt: "" });
  const restartedLifecycle = createIngestJobLifecycleService({
    id: (prefix) => `${prefix}_1`,
    appendAuditEvent: async () => {},
    jobStore: store
  });
  const resumed = await restartedLifecycle.resume(() => async () => ({ ok: true, retried: true }), {
    types: ["ingest-materials"]
  });

  assert.deepEqual(resumed.resumed, ["job_retry"]);
  const completed = await waitForJob(store, "job_retry", "completed");
  assert.equal(completed.result.retried, true);
});

test("ingest job lifecycle records cancellation through the active job signal", async () => {
  const store = createMemoryJobStore();
  const lifecycle = createIngestJobLifecycleService({
    id: (prefix) => `${prefix}_1`,
    appendAuditEvent: async () => {},
    jobStore: store
  });

  lifecycle.run("job_cancel", async (context) => {
    while (!context.signal.aborted) await sleep(2);
    const error = new Error("任务已终止");
    error.name = "AbortError";
    throw error;
  }, { type: "ingest-materials", payload: { companyName: "取消公司" } });

  await waitForJob(store, "job_cancel", "running");
  const cancel = await lifecycle.cancel({ jobId: "job_cancel", actor: "tester" });
  assert.equal(cancel.ok, true);
  const cancelled = await waitForJob(store, "job_cancel", "cancelled");
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.error, "任务已终止");
});

test("ingest job lifecycle fails stale running jobs by heartbeat timeout", async () => {
  const store = createMemoryJobStore([{
    id: "job_stale",
    type: "ingest-materials",
    status: "running",
    payload: { companyName: "超时公司" },
    heartbeatAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    startedAt: "2026-01-01T00:00:00.000Z"
  }]);
  const lifecycle = createIngestJobLifecycleService({
    id: (prefix) => `${prefix}_1`,
    appendAuditEvent: async () => {},
    jobStore: store
  });

  const result = await lifecycle.cleanup({ staleRunningMs: 1 });
  const stale = await store.findJob("job_stale");

  assert.equal(result.staleJobs, 1);
  assert.equal(stale.status, "failed");
  assert.match(stale.error, /心跳|自动终止/);
});

function createMemoryJobStore(initialJobs = []) {
  let jobs = initialJobs.map((job) => ({ ...job }));
  return {
    readJobs: async () => jobs.map((job) => ({ ...job })),
    writeJobs: async (nextJobs) => {
      jobs = nextJobs.map((job) => ({ ...job }));
      return { jobs };
    },
    findJob: async (jobId) => jobs.find((job) => job.id === jobId) || null,
    upsertJob: async (record) => {
      const index = jobs.findIndex((job) => job.id === record.id);
      if (index >= 0) jobs[index] = { ...jobs[index], ...record };
      else jobs.unshift({ ...record });
      return record;
    }
  };
}

async function waitForJob(store, jobId, status) {
  for (let index = 0; index < 100; index += 1) {
    const job = await store.findJob(jobId);
    if (job?.status === status) return job;
    await sleep(5);
  }
  assert.fail(`job ${jobId} did not reach ${status}`);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
