/* eslint no-unused-vars: 0 -- split scenario files intentionally share a stable fixture preamble */
const test = require("node:test");

const assert = require("node:assert/strict");

const { createJobManager } = require("../storage/jobs/job-manager.js");

test("resumePersistedJobs honors job priority before persisted order", async () => {
  const resumed = [];
  let state = {
    jobs: [{
      id: "job_financing_radar",
      type: "ingest-materials",
      status: "queued",
      payload: { entryType: "公司", uploader: "融资雷达后台", channel: "融资雷达" },
      createdAt: "2026-06-24T00:00:02.000Z"
    }, {
      id: "job_manual_industry",
      type: "ingest-materials",
      status: "queued",
      payload: { entryType: "行业", uploader: "用户" },
      createdAt: "2026-06-24T00:00:01.000Z"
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

  const result = await manager.resumePersistedJobs((job) => async () => {
    resumed.push(job.id);
    return { ok: true };
  }, {
    types: ["ingest-materials"],
    maxResume: 1,
    jobPriority: (job) => job.payload?.entryType === "行业" ? 0 : 20
  });

  assert.deepEqual(result.resumed, ["job_manual_industry"]);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(resumed, ["job_manual_industry"]);
});

test("resumePersistedJobs uses lightweight runnable job reader when available", async () => {
  const calls = [];
  const upserts = [];
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    jobStore: {
      readJobs: async () => {
        throw new Error("full readJobs should not be used for resume");
      },
      readRunnableJobs: async (options) => {
        calls.push(["readRunnableJobs", options]);
        return [{
          id: "job_light_resume",
          type: "ingest-materials",
          status: "queued",
          payload: { entryType: "公司", entryName: "轻量恢复" },
          checkpoint: { step: "queued" },
          updatedAt: "2026-07-09T00:00:00.000Z"
        }];
      },
      writeJobs: async (jobs) => {
        calls.push(["writeJobs", jobs.map((job) => job.id)]);
      },
      findJob: async () => null,
      upsertJob: async (record) => {
        upserts.push(record);
        return record;
      }
    }
  });

  const result = await manager.resumePersistedJobs((job) => async () => {
    assert.equal(job.payload.entryName, "轻量恢复");
    return { ok: true };
  }, { types: ["ingest-materials"], maxResume: 1 });
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.deepEqual(result.resumed, ["job_light_resume"]);
  assert.equal(calls[0][0], "readRunnableJobs");
  assert.deepEqual(calls[0][1], {
    types: ["ingest-materials"],
    statuses: ["queued", "running"],
    limit: 500
  });
  assert.equal(upserts[0].id, "job_light_resume");
});

test("resumePersistedJobs classifies a claim held by another worker as a conflict", async () => {
  const candidate = {
    id: "job_competing_claim",
    type: "industry-prospectus-analysis",
    status: "queued",
    version: 0,
    payload: { filename: "filing.pdf" }
  };
  const manager = createJobManager({
    id: () => "lease_local",
    appendAuditEvent: async () => {},
    jobStore: {
      readRunnableJobs: async () => [candidate],
      findJob: async () => ({
        ...candidate,
        status: "running",
        version: 1,
        leaseId: "lease_other",
        leaseExpiresAt: new Date(Date.now() + 60_000).toISOString()
      }),
      claimJob: async () => null,
      writeJobs: async () => {}
    }
  });

  const result = await manager.resumePersistedJobs(
    () => async () => ({ ok: true }),
    { types: ["industry-prospectus-analysis"] }
  );

  assert.deepEqual(result.candidateJobIds, [candidate.id]);
  assert.deepEqual(result.resumed, []);
  assert.deepEqual(result.claimConflicts, [candidate.id]);
});

test("resumePersistedJobs rejects a silent claim miss when the candidate is unchanged", async () => {
  const candidate = {
    id: "job_silent_claim_miss",
    type: "industry-prospectus-analysis",
    status: "queued",
    version: 0,
    payload: { filename: "filing.pdf" }
  };
  const manager = createJobManager({
    id: () => "lease_local",
    appendAuditEvent: async () => {},
    jobStore: {
      readRunnableJobs: async () => [candidate],
      findJob: async () => candidate,
      claimJob: async () => null,
      writeJobs: async () => {}
    }
  });

  await assert.rejects(
    manager.resumePersistedJobs(
      () => async () => ({ ok: true }),
      { types: ["industry-prospectus-analysis"] }
    ),
    /JOB_CLAIM_NO_TRANSITION.*job_silent_claim_miss/
  );
});

test("resumePersistedJobs can demote deferred running jobs back to queued", async () => {
  let state = {
    jobs: [{
      id: "job_manual_a",
      type: "ingest-materials",
      status: "running",
      payload: { entryType: "行业" },
      createdAt: "2026-06-24T00:00:01.000Z",
      progress: { stage: "deep-research", message: "旧任务运行中" }
    }, {
      id: "job_manual_b",
      type: "ingest-materials",
      status: "running",
      payload: { entryType: "行业" },
      createdAt: "2026-06-24T00:00:02.000Z",
      progress: { stage: "deep-research", message: "另一个旧任务运行中" }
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

  const result = await manager.resumePersistedJobs((job) => async () => ({ ok: true, id: job.id }), {
    types: ["ingest-materials"],
    maxResume: 1,
    demoteDeferredRunning: true
  });

  assert.deepEqual(result.resumed, ["job_manual_a"]);
  assert.equal(state.jobs.find((job) => job.id === "job_manual_b").status, "queued");
  assert.match(state.jobs.find((job) => job.id === "job_manual_b").progress.message, /回到后台队列/);
});

test("resumePersistedJobs marks stale running jobs failed instead of resuming them", async () => {
  let state = {
    jobs: [{
      id: "job_stale",
      type: "ingest-materials",
      status: "running",
      payload: { entryType: "公司", entryName: "旧任务" },
      heartbeatAt: "2026-06-01T00:00:00.000Z",
      progressEvents: [{ stage: "public-enrichment", message: "旧搜索", updatedAt: "2026-06-01T00:00:00.000Z" }]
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

  assert.deepEqual(resumed.resumed, []);
  assert.deepEqual(resumed.staleJobs, ["job_stale"]);
  assert.equal(state.jobs[0].status, "failed");
  assert.match(state.jobs[0].error, /长时间无心跳/);
  assert.equal(state.jobs[0].progressEvents.length, 1);
});

test("cleanupPersistedJobs can fail stale running jobs", async () => {
  let state = {
    jobs: [{
      id: "job_stale_running",
      type: "ingest-materials",
      status: "running",
      heartbeatAt: "2026-06-01T00:00:00.000Z"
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

  const cleanup = await manager.cleanupPersistedJobs({ staleRunningMs: 60 * 1000 });

  assert.equal(cleanup.staleJobs, 1);
  assert.equal(state.jobs[0].status, "failed");
  assert.match(state.jobs[0].error, /长时间无心跳/);
});

test("markActiveJobsForResume keeps running jobs resumable on shutdown", async () => {
  let state = { jobs: [] };
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    }
  });

  manager.startBackgroundJob("job_shutdown", async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { ok: true };
  }, {
    type: "ingest-materials",
    payload: { entryType: "行业", entryName: "AI存储" }
  });

  await new Promise((resolve) => setTimeout(resolve, 5));
  const marked = await manager.markActiveJobsForResume("SIGTERM");

  assert.equal(marked.activeJobs, 1);
  assert.equal(marked.ok, true);
  assert.deepEqual(marked.failedJobIds, []);
  assert.equal(state.jobs[0].id, "job_shutdown");
  assert.equal(state.jobs[0].status, "running");
  assert.equal(state.jobs[0].shutdownReason, "SIGTERM");
  assert.ok(state.jobs[0].shutdownAt);
});


test("database scheduling deferral does not start, fail or requeue the original task", async () => {
  const candidate = { id: "repair-wait", type: "wiki-lint-remediation", status: "queued", version: 7,
    payload: { attempt: 2 }, checkpoint: { body: "retained" } };
  const wait = { ok: true, deferred: true, jobId: candidate.id, reason: "REMEDIATION_NOT_DUE", notBefore: "2026-09-29T01:05:00.000Z" };
  const manager = createJobManager({ id: () => "lease", appendAuditEvent: async () => {}, jobStore: {
    readRunnableJobs: async () => [candidate], claimJob: async () => wait,
    findJob: async () => assert.fail("waiting is not a claim conflict"),
    upsertJob: async () => assert.fail("waiting must not write task state"),
    requeueJob: async () => assert.fail("waiting must not requeue"), writeJobs: async () => assert.fail("no snapshot write")
  } });
  const result = await manager.resumePersistedJobs(() => async () => assert.fail("not due must not run"),
    { types: [candidate.type], demoteDeferredRunning: true });
  assert.deepEqual(result.resumed, []);
  assert.deepEqual(result.claimConflicts, []);
  assert.deepEqual(result.deferredJobs, [{ jobId: candidate.id, reason: wait.reason, notBefore: wait.notBefore }]);
  assert.equal(candidate.version, 7);
  assert.deepEqual(candidate.checkpoint, { body: "retained" });
});
