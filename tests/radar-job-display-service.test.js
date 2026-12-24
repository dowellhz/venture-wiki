const assert = require("node:assert/strict");
const test = require("node:test");
const {
  compactJobForDisplay,
  createRadarJobDisplayService,
  isCompanyIngestJob,
  isRadarIngestJob
} = require("../radar-company/radar-job-display-service.js");

test("radar job display marks company ingest jobs for detailed display", () => {
  const job = {
    id: "job_company",
    type: "ingest-materials",
    status: "running",
    payload: { entryType: "公司", companyName: "测试公司", channel: "融资雷达" },
    progress: { stage: "field-update", message: "正在生成公司基本信息" }
  };

  assert.equal(isCompanyIngestJob(job), true);
  const compact = compactJobForDisplay(job);
  assert.equal(compact.displayMode, "company-ingest");
  assert.equal(compact.payload.companyName, "测试公司");
  assert.equal(compact.progress.stage, "field-update");
});

test("radar job display keeps non-company tasks simple", () => {
  const compact = compactJobForDisplay({
    id: "job_vector",
    type: "material-vector-index",
    status: "running",
    payload: { companyName: "测试公司" },
    progress: { message: "正在后台写入向量索引" }
  });

  assert.equal(compact.displayMode, "simple");
  assert.equal(compact.progress.message, "正在后台写入向量索引");
});

test("radar job display retains publication outcome fields", () => {
  const compact = compactJobForDisplay({
    id: "job_draft",
    type: "ingest-materials",
    status: "completed",
    payload: { entryType: "公司", companyName: "测试公司" },
    result: { ok: true, autoApproved: false, draftId: "draft_1" }
  });

  assert.equal(compact.result.autoApproved, false);
  assert.equal(compact.result.draftId, "draft_1");
});

test("radar job display hydrates candidates with compact jobs", async () => {
  const service = createRadarJobDisplayService({
    jobStore: {
      findJob: async (jobId) => ({
        id: jobId,
        type: "ingest-materials",
        status: "queued",
        payload: { entryType: "公司", companyName: "候选公司" },
        progress: { stage: "queued", message: "任务已进入后台队列" }
      })
    }
  });

  const candidates = await service.hydrateCandidateJobs([{
    id: "candidate_1",
    companyName: "候选公司",
    autoIngestJobId: "job_1"
  }]);

  assert.equal(candidates[0].autoIngestJob.id, "job_1");
  assert.equal(candidates[0].autoIngestJob.displayMode, "company-ingest");
  assert.equal(candidates[0].autoIngestJob.progress.message, "任务已进入后台队列");
});

test("radar job display lists recent radar ingest jobs", async () => {
  let findCalled = false;
  const service = createRadarJobDisplayService({
    jobStore: {
      readIngestJobSummaries: async (options) => {
        assert.equal(options.radarOnly, true);
        return [{
          id: "job_financing_radar_1",
          type: "ingest-materials",
          status: "completed",
          payload: { entryType: "公司", companyName: "已入库公司", channel: "融资雷达" },
          result: { ok: true, autoApproved: true, entryId: "entry_1", entryTitle: "已入库公司" },
          progress: { stage: "completed", message: "AI 更新已生成，正在自动确认并发布。" },
          completedAt: "2026-07-04T01:00:00.000Z"
        }];
      },
      findJob: async () => {
        findCalled = true;
        throw new Error("listRadarIngestJobs should not hydrate full jobs");
      }
    }
  });

  const jobs = await service.listRadarIngestJobs({ limit: 5 });

  assert.equal(isRadarIngestJob({ id: "job_financing_radar_1", type: "ingest-materials", payload: {} }), true);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].displayMode, "company-ingest");
  assert.equal(jobs[0].result.entryId, "entry_1");
  assert.equal(jobs[0].result.autoApproved, true);
  assert.equal(jobs[0].progress.message, "AI 更新已生成，正在自动确认并发布。");
  assert.equal(findCalled, false);
});
