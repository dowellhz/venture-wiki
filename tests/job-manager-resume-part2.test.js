/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { createJobManager } = require("../storage/jobs/job-manager.js");

test("resumePersistedJobs restarts running persisted jobs with checkpoint data", async () => {
  const shutdownAt = new Date().toISOString();
  let state = {
    jobs: [{
      id: "job_resume",
      type: "ingest-materials",
      status: "running",
      payload: { entryType: "行业", entryName: "AI存储" },
      checkpoint: { openDeepResearch: { threadId: "thread_resume" } },
      shutdownAt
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

  const resumed = await manager.resumePersistedJobs((job) => async (context) => {
    assert.equal(job.payload.entryName, "AI存储");
    assert.equal(context.checkpointData.openDeepResearch.threadId, "thread_resume");
    const runningStatus = await manager.getJobStatus({ jobId: "job_resume" });
    assert.equal(runningStatus.resumed, true);
    assert.equal(runningStatus.shutdownAt, "");
    assert.equal(runningStatus.previousShutdownAt, shutdownAt);
    assert.equal(runningStatus.progress.stage, "resume");
    return { ok: true, resumed: true };
  }, { types: ["ingest-materials"] });

  assert.deepEqual(resumed.resumed, ["job_resume"]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(state.jobs[0].status, "completed");
  assert.equal(state.jobs[0].result.resumed, true);
});

test("resumePersistedJobs surfaces runnable queue read failures", async () => {
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    jobStore: {
      readRunnableJobs: async () => {
        throw new Error("queue read failed");
      },
      readJobs: async () => [],
      writeJobs: async () => {},
      findJob: async () => null,
      upsertJob: async (record) => record
    }
  });

  await assert.rejects(
    manager.resumePersistedJobs(() => async () => ({ ok: true })),
    /queue read failed/
  );
});

test("enqueuePersistedJob does not assign a lease before a worker claims it", async () => {
  let state = { jobs: [] };
  const manager = createJobManager({
    id: () => "job_queued",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    }
  });

  const result = await manager.enqueuePersistedJob("job_queued", {
    type: "industry-prospectus-analysis",
    payload: { filename: "filing.pdf" }
  });

  assert.equal(result.status, "queued");
  assert.equal(state.jobs.length, 1);
  assert.equal(state.jobs[0].leaseExpiresAt, "");
  assert.equal(state.jobs[0].leaseId, "");
});

test("resumePersistedJobs reconciles an existing result file instead of rerunning the handler", async () => {
  const finalized = [];
  let handlerRuns = 0;
  const persistedJob = {
    id: "job_finished_receipt",
    type: "industry-prospectus-analysis",
    status: "running",
    payload: { companyName: "星辰天合" },
    progress: { stage: "prospectus-persist", message: "阻断草稿已写入" },
    updatedAt: new Date().toISOString()
  };
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    jobResultStore: {
      readResultByJobId: async (jobId) => jobId === persistedJob.id
        ? { ok: true, status: "draft", draftId: "draft_starcloud" }
        : null,
      readResult: async () => null
    },
    jobStore: {
      readJobs: async () => [persistedJob],
      readRunnableJobs: async () => [persistedJob],
      writeJobs: async () => {},
      findJob: async () => persistedJob,
      upsertJob: async (record) => record,
      finalizeJob: async (record) => {
        finalized.push(record);
        return record;
      }
    }
  });

  const result = await manager.resumePersistedJobs(() => async () => {
    handlerRuns += 1;
    return { ok: true };
  }, { types: ["industry-prospectus-analysis"] });

  assert.deepEqual(result.resumed, []);
  assert.deepEqual(result.reconciled, ["job_finished_receipt"]);
  assert.equal(handlerRuns, 0);
  assert.equal(finalized.length, 1);
  assert.equal(finalized[0].status, "completed");
  assert.equal(finalized[0].result.draftId, "draft_starcloud");
});

test("resumePersistedJobs counts active same-type jobs against maxResume", async () => {
  const calls = [];
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    jobStore: {
      readJobs: async () => [],
      readRunnableJobs: async (options) => {
        calls.push(["readRunnableJobs", options]);
        return [{
          id: "job_paper_queued",
          type: "industry-paper-analysis",
          status: "queued",
          payload: { url: "https://arxiv.org/abs/1" },
          updatedAt: "2026-07-11T00:00:00.000Z"
        }];
      },
      writeJobs: async () => {},
      findJob: async () => null,
      upsertJob: async (record) => record
    }
  });
  manager.startBackgroundJob("job_paper_running", async () => new Promise(() => {}), {
    type: "industry-paper-analysis",
    payload: { url: "https://arxiv.org/abs/0" }
  });

  const result = await manager.resumePersistedJobs(() => async () => {
    throw new Error("queued paper job should wait for active paper job");
  }, {
    types: ["industry-paper-analysis"],
    maxResume: 1
  });

  assert.deepEqual(result.resumed, []);
  assert.equal(calls.length, 1);
});

test("resumePersistedJobs can keep selected running jobs out of deferred queue", async () => {
  let state = {
    jobs: [{
      id: "job_manual_a",
      type: "ingest-materials",
      status: "running",
      payload: { entryType: "行业" },
      createdAt: "2026-06-24T00:00:01.000Z"
    }, {
      id: "job_feishu_report_a",
      type: "ingest-materials",
      status: "running",
      payload: { entryType: "行业", channel: "飞书" },
      createdAt: "2026-06-24T00:00:02.000Z",
      progress: { stage: "industry-research", message: "飞书任务运行中" }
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

  const result = await manager.resumePersistedJobs((job) => {
    if (job.id === "job_feishu_report_a") return null;
    return async () => ({ ok: true, id: job.id });
  }, {
    types: ["ingest-materials"],
    maxResume: 1,
    demoteDeferredRunning: true,
    shouldDeferRunningJob: (job) => job.id !== "job_feishu_report_a"
  });

  assert.deepEqual(result.resumed, ["job_manual_a"]);
  assert.equal(state.jobs.find((job) => job.id === "job_feishu_report_a").status, "running");
  assert.equal(state.jobs.find((job) => job.id === "job_feishu_report_a").progress.message, "飞书任务运行中");
});

test("fresh heartbeat takes precedence over an old shutdown marker", async () => {
  const now = Date.parse("2026-07-23T05:00:00.000Z");
  let state = {
    jobs: [{
      id: "job_fresh_heartbeat",
      type: "ingest-materials",
      status: "running",
      shutdownAt: "2026-07-22T00:00:00.000Z",
      heartbeatAt: "2026-07-23T04:59:30.000Z",
      updatedAt: "2026-07-23T04:59:30.000Z"
    }]
  };
  const manager = createJobManager({
    id: (prefix) => `${prefix}_fresh`,
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => { state = JSON.parse(JSON.stringify(next)); return state; }
  });

  const result = await manager.resumePersistedJobs(() => async () => ({ ok: true }), {
    types: ["ingest-materials"],
    nowMs: now,
    staleRunningMs: 60 * 1000
  });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.deepEqual(result.staleJobs, []);
  assert.deepEqual(result.resumed, ["job_fresh_heartbeat"]);
  assert.equal(state.jobs[0].status, "completed");
});

test("resumePersistedJobs keeps stale queued jobs resumable", async () => {
  let state = {
    jobs: [{
      id: "job_queued_old",
      type: "ingest-materials",
      status: "queued",
      payload: { entryType: "人物", entryName: "旧排队任务" },
      heartbeatAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z"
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

  const resumed = await manager.resumePersistedJobs(() => async () => ({ ok: true }), { types: ["ingest-materials"] });
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.deepEqual(resumed.staleJobs, []);
  assert.deepEqual(resumed.resumed, ["job_queued_old"]);
  assert.notEqual(state.jobs[0].status, "failed");
});

test("summary includes persisted running jobs not yet resumed in memory", async () => {
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    readState: async () => ({
      jobs: [{
        id: "job_persisted_running",
        type: "ingest-materials",
        status: "running",
        payload: { entryType: "行业", entryName: "AI 存储", text: "长文本不应出现在摘要里" },
        startedAt: "2026-06-24T01:00:00.000Z",
        progress: { stage: "industry-research", message: "恢复等待中" },
        progressEvents: [{ stage: "industry-research", message: "恢复等待中", updatedAt: "2026-06-24T01:00:01.000Z" }],
        shutdownAt: "2026-06-24T01:02:00.000Z"
      }]
    }),
    writeState: async (next) => next
  });

  const status = await manager.getJobStatus({ jobId: "" });

  assert.equal(status.activeJobs.length, 1);
  assert.equal(status.activeJobs[0].jobId, "job_persisted_running");
  assert.equal(status.activeJobs[0].persisted, true);
  assert.deepEqual(status.activeJobs[0].payload, { entryType: "行业", entryName: "AI 存储" });
  assert.equal(status.activeJobs[0].progress.stage, "industry-research");
});

test("expired job recovery claims the original checkpoint and keeps the short lease on subsequent writes", async () => {
  const type = "us-company-radar-processing";
  const old = { type, id: "expired", status: "running", version: 9, payload: { actor: "worker" },
    checkpoint: { cursor: "saved" }, heartbeatAt: "2020-01-01", leaseExpiresAt: "2020-01-02", leaseId: "old" };
  const records = [];
  const claims = [];
  const manager = createJobManager({
    id: () => "new-owner", appendAuditEvent: async () => {},
    jobStore: {
      readRunnableJobs: async () => [
        { ...old, id: "foreign", type: "other" }, { ...old, id: "live", leaseExpiresAt: "2099-01-01" }, old
      ],
      writeJobs: async () => records.push("unexpected bulk write"),
      claimJob: async (id, options) => {
        claims.push([id, options]);
        return { ...old, leaseId: options.leaseId, version: 10 };
      },
      upsertJob: async (job, options) => {
        if (job.status === "running") records.push(options.leaseDurationMs);
        return job;
      }
    }
  });
  const checkpoints = [];
  const result = await manager.resumePersistedJobs(() => async context => {
    checkpoints.push(context.checkpointData);
    await context.checkpoint({ cursor: "next" });
    return { ok: true };
  }, { types: [type], reclaimExpiredLeases: true, leaseDurationMs: 90000, maxResume: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(result.resumed, ["expired"]);
  assert.deepEqual(result.staleJobs, []);
  assert.deepEqual(claims, [["expired", { expectedVersion: 9, expectedType: type, expectedPayload: old.payload,
    leaseId: "new-owner", leaseDurationMs: 90000 }]]);
  assert.deepEqual(checkpoints, [old.checkpoint]);
  assert.deepEqual(records, [90000, 90000]);
});
