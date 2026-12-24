const test = require("node:test");
const assert = require("node:assert/strict");
const { mkdtemp, readFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { createJobManager } = require("../storage/jobs/job-manager.js");
const { createJobResultStore } = require("../storage/jobs/job-result-store.js");
const { createJobResultPresenter } = require("../storage/jobs/job-result-presenter.js");

test("background job returns immediately and later exposes result", async () => {
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {}
  });

  const accepted = manager.startBackgroundJob("job_test", async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    return { ok: true, value: 42 };
  });

  assert.equal(accepted.accepted, true);
  assert.equal((await manager.getJobStatus({ jobId: "job_test" })).status, "running");

  await new Promise((resolve) => setTimeout(resolve, 30));
  const status = await manager.getJobStatus({ jobId: "job_test" });
  assert.equal(status.status, "completed");
  assert.equal(status.result.value, 42);
});

test("specific persisted job status uses direct lookup instead of reading all jobs", async () => {
  let readJobsCalled = false;
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    jobStore: {
      readJobs: async () => {
        readJobsCalled = true;
        return [];
      },
      writeJobs: async (jobs) => ({ jobs }),
      findJob: async (jobId) => ({
        id: jobId,
        type: "ingest-materials",
        status: "running",
        progress: { stage: "public-enrichment", message: "读取网页" },
        progressEvents: [{ stage: "public-enrichment", message: "读取网页" }]
      }),
      upsertJob: async (record) => record
    }
  });

  const status = await manager.getJobStatus({ jobId: "job_lookup" });

  assert.equal(status.ok, true);
  assert.equal(status.jobId, "job_lookup");
  assert.equal(status.status, "running");
  assert.equal(status.progress.stage, "public-enrichment");
  assert.equal(readJobsCalled, false);
});

test("summary persisted job status uses lightweight summaries instead of reading all jobs", async () => {
  const calls = [];
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    jobStore: {
      readJobs: async () => {
        throw new Error("summary status should not read full jobs");
      },
      readJobSummaries: async (options) => {
        calls.push(options);
        if (options.statuses.includes("queued")) {
          return [{
            id: "job_active",
            type: "ingest-materials",
            status: "queued",
            payload: { entryType: "公司", entryName: "轻量状态" },
            progress: { stage: "queued", status: "queued" }
          }];
        }
        return [{
          id: "job_done",
          type: "ingest-materials",
          status: "completed",
          payload: { entryType: "公司", entryName: "已完成" },
          result: { ok: true, entryId: "entry_1" }
        }];
      },
      findJob: async () => null,
      upsertJob: async (record) => record
    }
  });

  const status = await manager.getJobStatus({ jobId: "" });

  assert.equal(status.activeJobs[0].jobId, "job_active");
  assert.equal(status.completedJobs[0].jobId, "job_done");
  assert.deepEqual(calls.map((call) => call.statuses), [
    ["queued", "running"],
    ["completed", "failed", "cancelled"]
  ]);
});

test("background job sanitizes html error pages in failed status", async () => {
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

  manager.startBackgroundJob("job_html_error", async () => {
    throw new Error("<!DOCTYPE html><html><head><title>wiki.example | 502: Bad gateway</title></head><body>Cloudflare</body></html>");
  }, {
    type: "ingest-materials",
    payload: { entryType: "行业", entryName: "AI存储" }
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  const status = await manager.getJobStatus({ jobId: "job_html_error" });

  assert.equal(status.status, "failed");
  assert.match(status.error, /502 Bad Gateway/);
  assert.doesNotMatch(status.error, /<!DOCTYPE html|Cloudflare/);
  assert.doesNotMatch(state.jobs[0].error, /<!DOCTYPE html|Cloudflare/);
});

test("background job persists compact result state and ingest results", async () => {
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
  const largeText = "研究正文".repeat(5000);

  manager.startBackgroundJob("job_large_result", async () => ({
    ok: true,
    state: {
      entries: [],
      sources: [],
      drafts: [{
        id: "draft_1",
        companyIntro: largeText,
        sections: { 研究报告: largeText },
        analysis: { companyIntroData: { body: largeText } }
      }]
    },
    ingestResults: [{
      draft: { id: "draft_2", companyIntro: largeText, sections: { 研究报告: largeText } },
      source: { id: "source_1", parsedText: largeText, publicPages: [{ rawText: largeText }] },
      material: { text: largeText, markdown: largeText }
    }]
  }), {
    type: "ingest-materials",
    payload: { entryType: "行业", entryName: "大报告" }
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  const result = state.jobs[0].result;
  assert.ok(JSON.stringify(result).length < 40000);
  assert.ok(result.state.drafts[0].companyIntro.length < largeText.length);
  assert.ok(result.ingestResults[0].source.publicPages[0].rawText.length < largeText.length);
  assert.ok(result.ingestResults[0].material.text.length < largeText.length);
});

test("background job stores large result outside state and hydrates it on status read", async () => {
  let state = { jobs: [] };
  const dataDir = await mkdtemp(path.join(os.tmpdir(), "enterprise-wiki-job-results-"));
  const manager = createJobManager({
    id: () => "job_test",
    appendAuditEvent: async () => {},
    readState: async () => state,
    writeState: async (next) => {
      state = JSON.parse(JSON.stringify(next));
      return state;
    },
    jobResultStore: createJobResultStore({ dataDir }),
    jobResultInlineMaxBytes: 1024
  });
  const largeText = "研究正文".repeat(5000);

  manager.startBackgroundJob("job_external_result", async () => ({
    ok: true,
    entryId: "entry_1",
    draftId: "draft_1",
    state: {
      entries: [{ id: "entry_1", companyIntro: largeText }],
      sources: [],
      drafts: [{ id: "draft_1", companyIntro: largeText, sections: { 研究报告: largeText } }]
    }
  }), {
    type: "ingest-materials",
    payload: { entryType: "行业", entryName: "大报告" }
  });

  await waitFor(() => state.jobs[0]?.status === "completed");
  const storedSummary = state.jobs[0].result;
  assert.equal(storedSummary.entryId, "entry_1");
  assert.ok(storedSummary.resultRef);
  assert.ok(storedSummary.resultBytes > 1024);
  assert.equal(storedSummary.state, undefined);

  const storedContent = await readFile(path.join(dataDir, storedSummary.resultRef), "utf8");
  assert.match(storedContent, /"entryId": "entry_1"/);

  const status = await manager.getJobStatus({ jobId: "job_external_result" });
  assert.equal(status.result.entryId, "entry_1");
  assert.equal(status.result.state.entries[0].id, "entry_1");
  assert.ok(status.result.state.drafts[0].companyIntro.length < largeText.length);
});

async function waitFor(predicate, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.fail(`condition was not met within ${timeoutMs}ms`);
}

test("financing radar background jobs persist only lightweight result summaries", async () => {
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
  const largeText = "雷达抓取正文".repeat(10000);

  manager.startBackgroundJob("job_financing_radar_test", async () => ({
    ok: true,
    entryId: "entry_1",
    draftId: "draft_1",
    companyName: "测试公司",
    autoApproved: true,
    state: {
      entries: [{ id: "entry_1", companyIntro: largeText }],
      drafts: [{ id: "draft_1", companyIntro: largeText }],
      sources: [{ id: "source_1", parsedText: largeText }],
      financingRadar: { candidates: [{ companyName: "测试公司" }] }
    }
  }), {
    type: "ingest-materials",
    payload: { uploader: "融资雷达后台", channel: "融资雷达", companyName: "测试公司" }
  });

  await new Promise((resolve) => setTimeout(resolve, 20));
  const result = state.jobs[0].result;
  assert.equal(result.entryId, "entry_1");
  assert.equal(result.companyName, "测试公司");
  assert.equal(result.state, undefined);
  assert.deepEqual(result.stateSummary, {
    entries: 1,
    drafts: 1,
    sources: 1,
    financingRadarCandidates: 1
  });
  assert.ok(JSON.stringify(result).length < 2000);
});

test("summary persistence policy strips US radar state before external result storage", async () => {
  let writes = 0;
  const presenter = createJobResultPresenter({
    jobResultInlineMaxBytes: 2048,
    jobResultStore: { writeResult: async () => { writes += 1; return {}; } }
  });
  const result = await presenter.preparePersistedJobResult({
    ok: true,
    state: { entries: [{ companyIntro: "large".repeat(10000) }], drafts: [], sources: [] }
  }, {
    jobId: "job_us_company_processing_1",
    type: "us-company-radar-processing",
    payload: { resultPersistence: "summary" }
  });

  assert.equal(writes, 0);
  assert.equal(result.state, undefined);
  assert.deepEqual(result.stateSummary, { entries: 1, drafts: 0, sources: 0, financingRadarCandidates: undefined });
});
