const test = require("node:test");
const assert = require("node:assert/strict");
const { createJobManager } = require("../storage/jobs/job-manager.js");

test("background job accepts duplicate jobId idempotently", async () => {
  let runs = 0;
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {}
  });

  const first = manager.startBackgroundJob("job_same", async () => {
    runs += 1;
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { ok: true, value: runs };
  });
  const second = manager.startBackgroundJob("job_same", async () => {
    runs += 1;
    return { ok: true, value: runs };
  });

  assert.equal(first.accepted, true);
  assert.equal(second.accepted, true);
  assert.equal(second.duplicate, true);
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(runs, 1);
  assert.equal((await manager.getJobStatus({ jobId: "job_same" })).result.value, 1);
});

test("background job exposes progress while running", async () => {
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {}
  });

  manager.startBackgroundJob("job_progress", async (context) => {
    context.reportProgress({
      stage: "ai-analysis",
      stageIndex: 2,
      message: "正在整理草稿",
      companyResearchGroup: "business",
      companyResearchGroupLabel: "产品业务",
      companyResearchGroupStatus: "planned",
      companyResearchGroupSummary: "1/6"
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    return { ok: true };
  });

  await new Promise((resolve) => setTimeout(resolve, 5));
  const status = await manager.getJobStatus({ jobId: "job_progress" });
  assert.equal(status.status, "running");
  assert.equal(status.progress.stage, "ai-analysis");
  assert.equal(status.progress.stageIndex, 2);
  assert.equal(status.progress.message, "正在整理草稿");
  assert.equal(status.progress.companyResearchGroup, "business");
  assert.equal(status.progress.companyResearchGroupLabel, "产品业务");
  assert.equal(status.progress.companyResearchGroupStatus, "planned");
  assert.equal(status.progress.companyResearchGroupSummary, "1/6");
});

test("background job persists payload, progress and checkpoint", async () => {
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

  manager.startBackgroundJob("job_persist", async (context) => {
    context.reportProgress({ stage: "industry-research", message: "研究中" });
    await context.checkpoint({ openDeepResearch: { threadId: "thread_1" } });
    await new Promise((resolve) => setTimeout(resolve, 20));
    return { ok: true, entryId: "entry_1" };
  }, {
    type: "ingest-materials",
    payload: { entryType: "行业", entryName: "具身智能" }
  });

  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal(state.jobs[0].id, "job_persist");
  assert.equal(state.jobs[0].type, "ingest-materials");
  assert.equal(state.jobs[0].payload.entryName, "具身智能");
  assert.equal(state.jobs[0].progress.stage, "industry-research");
  assert.equal(state.jobs[0].checkpoint.openDeepResearch.threadId, "thread_1");

  await new Promise((resolve) => setTimeout(resolve, 35));
  assert.equal(state.jobs[0].status, "completed");
  assert.equal(state.jobs[0].result.entryId, "entry_1");
});

test("background job treats returned failure result as failed", async () => {
  let state = { jobs: [] };
  const auditEvents = [];
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async (type, detail) => {
      auditEvents.push({ type, detail });
    },
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    }
  });

  manager.startBackgroundJob("job_failed_result", async () => {
    return { ok: false, error: "论文解读质量不足", paperId: "paper_1" };
  }, {
    type: "industry-paper-analysis",
    payload: { url: "https://arxiv.org/abs/2411.02651" }
  });

  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.equal(state.jobs[0].status, "failed");
  assert.equal(state.jobs[0].error, "论文解读质量不足");
  assert.equal(state.jobs[0].result.ok, false);
  assert.equal(state.jobs[0].result.paperId, "paper_1");
  assert.equal(auditEvents.some((event) => event.type === "job.failed"), true);
  const status = await manager.getJobStatus({ jobId: "job_failed_result" });
  assert.equal(status.status, "failed");
  assert.equal(status.ok, false);
});
