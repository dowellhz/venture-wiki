const test = require("node:test");
const assert = require("node:assert/strict");

const jobSummaryApi = require("../frontend/app-job-summary-controller.js");

function sampleSummary(overrides = {}) {
  return {
    activeJobs: [{
      jobId: "job_1",
      status: "running",
      type: "ingest",
      payload: { entryType: "公司", entryName: "测试公司" },
      progress: { stage: "search", message: "检索中" }
    }],
    ...overrides
  };
}

test("app job summary controller builds stable summary keys", () => {
  const summary = sampleSummary();

  assert.equal(
    jobSummaryApi.buildJobSummaryKey(summary),
    "job_1:running:ingest:公司:测试公司:search:检索中"
  );
  assert.equal(
    jobSummaryApi.buildDirectoryJobSummaryKey(summary, "公司"),
    "job_1:running:ingest:测试公司:search:检索中"
  );
  assert.equal(jobSummaryApi.buildDirectoryJobSummaryKey(summary, "人物"), "");
});

test("app job summary controller hydrates state and rerenders changed directory jobs", async () => {
  let uiState = { jobSummary: null };
  let renderCount = 0;
  const controller = jobSummaryApi.create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: { requestJson: async () => sampleSummary() },
    getUiState: () => uiState,
    setUiState: (next) => { uiState = next; },
    nowIso: () => "2026-07-06T00:00:00.000Z",
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "公司",
    getSelectedEntryId: () => "",
    renderWikiRoute: () => { renderCount += 1; }
  });

  const payload = await controller.hydrateJobSummary();

  assert.equal(payload.activeJobs.length, 1);
  assert.equal(uiState.jobSummaryUpdatedAt, "2026-07-06T00:00:00.000Z");
  assert.equal(renderCount, 1);
});

test("app job summary controller polls active jobs at fast interval", async () => {
  const scheduled = [];
  const controller = jobSummaryApi.create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: { requestJson: async () => sampleSummary() },
    getUiState: () => ({}),
    setUiState: () => {},
    getCurrentView: () => "wiki",
    getWikiDirectoryType: () => "公司",
    getAuthenticated: () => true,
    setTimeoutRef: (callback, delay) => {
      scheduled.push({ callback, delay });
    }
  });

  controller.startJobSummaryPolling();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(controller.isPollingStarted(), true);
  assert.equal(scheduled[0].delay, 8000);
});

test("app job summary controller keeps fast polling for active overseas ingest", async () => {
  const scheduled = [];
  let usRefreshes = 0;
  const controller = jobSummaryApi.create({
    apiBase: "http://127.0.0.1:1234",
    apiClient: { requestJson: async () => ({ activeJobs: [] }) },
    getUiState: () => ({}),
    setUiState: () => {},
    getCurrentView: () => "us",
    getAuthenticated: () => true,
    hydrateUsCompanyRadarStatus: async (options) => {
      assert.deepEqual(options, { activityOnly: true });
      usRefreshes += 1;
      return { status: { candidates: [{ nameEn: "Meshy", ingestStatus: "running" }] } };
    },
    setTimeoutRef: (callback, delay) => {
      scheduled.push({ callback, delay });
    }
  });

  controller.startJobSummaryPolling();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(usRefreshes, 1);
  assert.equal(scheduled[0].delay, 8000);
});
