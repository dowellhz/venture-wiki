const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");

test("job result store reads a terminal result by stable job id", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-job-result-"));
  const store = createJobResultStore({ dataDir });
  await store.writeResult("job_receipt", { ok: true, status: "draft", draftId: "draft_1" });

  assert.deepEqual(await store.readResultByJobId("job_receipt"), {
    ok: true,
    status: "draft",
    draftId: "draft_1"
  });
  assert.equal(await store.readResultByJobId("job_missing"), null);
});

test("cleanupPersistedJobs removes old terminal jobs and external result files", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-job-cleanup-"));
  const jobResultStore = createJobResultStore({ dataDir });
  const storage = await jobResultStore.writeResult("job_old", { ok: true, value: "old" });
  let state = {
    jobs: [{
      id: "job_old",
      type: "ingest-materials",
      status: "completed",
      completedAt: "2026-06-01T00:00:00.000Z",
      result: { ok: true, resultRef: storage.resultRef }
    }, {
      id: "job_running",
      type: "ingest-materials",
      status: "running",
      startedAt: "2026-06-01T00:00:00.000Z"
    }, {
      id: "job_recent",
      type: "ingest-materials",
      status: "completed",
      completedAt: new Date().toISOString(),
      result: { ok: true }
    }]
  };
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    },
    jobResultStore
  });

  const cleanup = await manager.cleanupPersistedJobs({ maxAgeMs: 24 * 60 * 60 * 1000, maxCompleted: 20 });

  assert.equal(cleanup.removedJobs, 1);
  assert.equal(cleanup.staleJobs, 1);
  assert.deepEqual(state.jobs.map((job) => job.id).sort(), ["job_recent", "job_running"]);
  assert.equal(state.jobs.find((job) => job.id === "job_running").status, "failed");
  await assert.rejects(() => readFile(path.join(dataDir, storage.resultRef), "utf8"));
});

test("cleanupPersistedJobs delegates postgres cleanup without reading full jobs", async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-job-cleanup-pg-"));
  const jobResultStore = createJobResultStore({ dataDir });
  const storage = await jobResultStore.writeResult("job_old", { ok: true, value: "old" });
  const calls = [];
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    jobStore: {
      cleanupJobs: async (options) => {
        calls.push(options);
        return {
          ok: true,
          removedJobs: 1,
          staleJobs: 2,
          resultRefs: [storage.resultRef]
        };
      },
      readJobs: async () => {
        throw new Error("full readJobs should not be used for delegated cleanup");
      },
      findJob: async () => null,
      upsertJob: async (record) => record
    },
    jobResultStore
  });

  const cleanup = await manager.cleanupPersistedJobs({
    maxAgeMs: 24 * 60 * 60 * 1000,
    maxCompleted: 0,
    staleRunningMs: 60 * 1000
  });

  assert.equal(cleanup.removedJobs, 1);
  assert.equal(cleanup.staleJobs, 2);
  assert.deepEqual(cleanup.deletedResultRefs, [storage.resultRef]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].maxCompleted, 0);
  assert.equal(calls[0].protectedIndustryFailures, 20);
  await assert.rejects(() => readFile(path.join(dataDir, storage.resultRef), "utf8"));
});

test("cleanupPersistedJobs reserves recent failed industry research checkpoints", async () => {
  let state = {
    jobs: [{
      id: "job_industry_failed",
      type: "ingest-materials",
      status: "failed",
      payload: { entryType: "行业", entryName: "Agent OS" },
      checkpoint: { openDeepResearch: { threadId: "thread_1", runId: "run_1" } },
      completedAt: new Date().toISOString()
    }, {
      id: "job_regular_failed",
      type: "ingest-materials",
      status: "failed",
      payload: { entryType: "公司" },
      completedAt: new Date().toISOString()
    }]
  };
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    }
  });

  await manager.cleanupPersistedJobs({ maxCompleted: 0, protectedIndustryFailures: 20 });

  assert.deepEqual(state.jobs.map((job) => job.id), ["job_industry_failed"]);
  assert.equal(state.jobs[0].checkpoint.openDeepResearch.runId, "run_1");
});
