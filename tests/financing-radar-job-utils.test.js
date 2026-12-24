const test = require("node:test");
const assert = require("node:assert/strict");
const {
  collectActiveRadarIngestCompanies,
  collectRecentRadarIngestCompanies,
  collectRadarIngestCompanies,
  compactRadarSourcePages,
  collectActiveRadarIngestJobs,
  collectCapacityOccupyingRadarIngestJobs
} = require("../radar-company/auto-ingest-utils.js");

test("radar auto ingest utils collect active radar ingest companies", () => {
  const jobs = [{
    id: "job_financing_radar_1",
    type: "ingest-materials",
    status: "queued",
    payload: { companyName: "CroíValve", channel: "融资雷达" }
  }, {
    id: "job_manual_1",
    type: "ingest-materials",
    status: "queued",
    payload: { companyName: "ManualCo", channel: "网页上传" }
  }, {
    id: "job_financing_radar_2",
    type: "ingest-materials",
    status: "failed",
    payload: { companyName: "FailedCo", channel: "融资雷达" }
  }, {
    id: "job_other",
    type: "ingest-materials",
    status: "running",
    payload: { companyName: "汇光创新", uploader: "融资雷达后台" }
  }];
  const activeJobs = collectActiveRadarIngestJobs(jobs);
  const companies = collectActiveRadarIngestCompanies(jobs);

  assert.equal(activeJobs.length, 2);
  assert.equal(companies.has("crovalve"), true);
  assert.equal(companies.has("汇光创新"), true);
  assert.equal(companies.has("manualco"), false);
  assert.equal(companies.has("failedco"), false);
});

test("radar auto ingest utils collect recent completed radar companies", () => {
  const now = Date.parse("2026-06-25T12:00:00.000Z");
  const companies = collectRecentRadarIngestCompanies([{
    id: "job_financing_radar_recent",
    type: "ingest-materials",
    status: "completed",
    updatedAt: "2026-06-25T11:00:00.000Z",
    payload: { companyName: "赛那德", channel: "融资雷达" }
  }, {
    id: "job_financing_radar_old",
    type: "ingest-materials",
    status: "completed",
    updatedAt: "2026-06-20T11:00:00.000Z",
    payload: { companyName: "旧公司", channel: "融资雷达" }
  }, {
    id: "job_financing_radar_failed",
    type: "ingest-materials",
    status: "failed",
    updatedAt: "2026-06-25T11:00:00.000Z",
    payload: { companyName: "失败公司", channel: "融资雷达" }
  }], 24 * 60 * 60 * 1000, now);

  assert.equal(companies.has("赛那德"), true);
  assert.equal(companies.has("旧公司"), false);
  assert.equal(companies.has("失败公司"), false);
});

test("radar auto ingest capacity excludes stopped and stale-heartbeat jobs", () => {
  const nowMs = Date.parse("2026-08-01T00:10:00.000Z");
  const jobs = [{
    id: "job_financing_radar_fresh",
    type: "ingest-materials",
    status: "running",
    heartbeatAt: "2026-08-01T00:09:30.000Z",
    payload: { companyName: "新鲜任务" }
  }, {
    id: "job_financing_radar_stale",
    type: "ingest-materials",
    status: "running",
    heartbeatAt: "2026-08-01T00:07:00.000Z",
    payload: { companyName: "失联任务" }
  }, {
    id: "job_financing_radar_shutdown",
    type: "ingest-materials",
    status: "running",
    heartbeatAt: "2026-08-01T00:09:50.000Z",
    shutdownAt: "2026-08-01T00:09:55.000Z",
    payload: { companyName: "停机任务" }
  }, {
    id: "job_financing_radar_queued",
    type: "ingest-materials",
    status: "queued",
    payload: { companyName: "排队任务" }
  }];

  const capacityJobs = collectCapacityOccupyingRadarIngestJobs(jobs, {
    nowMs,
    heartbeatStaleMs: 2 * 60 * 1000
  });

  assert.deepEqual(capacityJobs.map(({ id }) => id), [
    "job_financing_radar_fresh",
    "job_financing_radar_queued"
  ]);
  assert.equal(collectActiveRadarIngestJobs(jobs).length, 4);
});

test("radar auto ingest utils collect all existing radar job companies", () => {
  const companies = collectRadarIngestCompanies([{
    id: "job_financing_radar_old_completed",
    type: "ingest-materials",
    status: "completed",
    updatedAt: "2026-05-01T00:00:00.000Z",
    payload: { companyName: "赛那德", channel: "融资雷达" }
  }, {
    id: "job_financing_radar_queued",
    type: "ingest-materials",
    status: "queued",
    payload: { entryName: "汇光创新", channel: "融资雷达" }
  }, {
    id: "job_financing_radar_failed",
    type: "ingest-materials",
    status: "failed",
    payload: { companyName: "失败公司", channel: "融资雷达" }
  }, {
    id: "job_financing_radar_cancelled",
    type: "ingest-materials",
    status: "cancelled",
    payload: { companyName: "取消公司", channel: "融资雷达" }
  }, {
    id: "job_manual_completed",
    type: "ingest-materials",
    status: "completed",
    payload: { companyName: "手动公司", channel: "网页上传" }
  }]);

  assert.equal(companies.has("赛那德"), true);
  assert.equal(companies.has("汇光创新"), true);
  assert.equal(companies.has("失败公司"), false);
  assert.equal(companies.has("取消公司"), false);
  assert.equal(companies.has("手动公司"), false);
});

test("radar auto ingest utils compact radar source pages with bounded text", () => {
  const pages = [{
    url: "https://example.com/one",
    title: "第一页",
    query: "融资查询",
    rawText: "A".repeat(100),
    searchSummary: "摘要一",
    rawMarkdown: "M".repeat(1000)
  }, {
    url: "https://example.com/two",
    title: "第二页",
    rawText: "B".repeat(100),
    searchSummary: "摘要二"
  }, {
    url: "https://example.com/three",
    title: "第三页",
    rawText: "C".repeat(100)
  }];

  const compact = compactRadarSourcePages(pages, {
    maxPages: 2,
    maxRawTextChars: 30,
    maxSearchSummaryChars: 4,
    maxTotalRawTextChars: 45
  });

  assert.equal(compact.length, 2);
  assert.equal(compact[0].rawText.length, 30);
  assert.equal(compact[1].rawText.length, 15);
  assert.equal(compact[0].searchSummary, "摘要一");
  assert.equal(Object.hasOwn(compact[0], "rawMarkdown"), false);
});
