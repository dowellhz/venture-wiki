const test = require("node:test");
const assert = require("node:assert/strict");
const { createPaperStoreAdapter } = require("../industry-paper/paper-runtime.js");
const { createIndustryPaperRoutes } = require("../routes/industry-paper-routes.js");

test("industry paper routes create, read and retry paper analysis", async () => {
  const calls = [];
  let responsePayload = null;
  const routes = createIndustryPaperRoutes({
    json: async (_res, payload) => { responsePayload = payload; return true; },
    readBodyJson: async () => ({ industryTitle: "具身智能" }),
    runCancelableJob: async (_jobId, run) => run({}),
    paperWorkflowService: {
      createPaperAnalysis: async (payload) => { calls.push(["create", payload]); return { ok: true, paperId: "paper_1" }; },
      readPaper: async (paperId) => { calls.push(["read", paperId]); return { ok: true, paper: { id: paperId } }; },
      retryPaperAnalysis: async (paperId, payload) => { calls.push(["retry", paperId, payload]); return { ok: true, paperId }; }
    }
  });

  assert.equal(await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-papers")), true);
  assert.equal(responsePayload.ok, true);
  assert.deepEqual(calls[0][0], "create");

  assert.equal(await routes.handle({ method: "GET" }, {}, new URL("http://x/api/industry-papers/paper_1")), true);
  assert.equal(responsePayload.paper.id, "paper_1");

  assert.equal(await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-papers/paper_1/retry")), true);
  assert.deepEqual(calls[2][0], "retry");
});

test("industry paper routes enqueue background analysis jobs", async () => {
  const calls = [];
  let responsePayload = null;
  const routes = createIndustryPaperRoutes({
    json: async (_res, payload) => { responsePayload = payload; return true; },
    readBodyJson: async () => ({ jobId: "job_paper_queued", background: true, url: "https://arxiv.org/abs/2412.19437" }),
    enqueuePersistedJob: async (jobId, metadata) => {
      calls.push([jobId, metadata]);
      return { ok: true, accepted: true, queued: true, jobId, status: "queued" };
    },
    startBackgroundJob: () => {
      throw new Error("startBackgroundJob should not run when queue is available");
    },
    paperWorkflowService: {
      createPaperAnalysis: async () => {
        throw new Error("paper analysis should not run synchronously");
      }
    }
  });

  assert.equal(await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-papers")), true);

  assert.deepEqual(responsePayload, { ok: true, accepted: true, queued: true, jobId: "job_paper_queued", status: "queued" });
  assert.equal(calls[0][0], "job_paper_queued");
  assert.equal(calls[0][1].type, "industry-paper-analysis");
  assert.equal(calls[0][1].payload.url, "https://arxiv.org/abs/2412.19437");
  assert.match(calls[0][1].payload.paperId, /^paper_job_/u);
});

test("industry paper registry adapter exposes reusable paper source lookup", async () => {
  const calls = [];
  const paperStore = createPaperStoreAdapter({
    upsertPaper: async () => {},
    readPaperById: async () => {},
    upsertPaperSource: async () => {},
    listPaperSources: async () => [],
    findReusablePaperSourceByUrl: async (urls) => {
      calls.push(urls);
      return { id: "source_1", pdfRef: "/tmp/paper.pdf" };
    }
  });
  const result = await paperStore.findReusablePaperSourceByUrl(["https://arxiv.org/html/2606.19348v1"]);
  assert.equal(result.pdfRef, "/tmp/paper.pdf");
  assert.deepEqual(calls, [["https://arxiv.org/html/2606.19348v1"]]);
});

test("industry paper routes reject new work when no analysis provider is ready", async () => {
  let responsePayload = null;
  let queued = false;
  const routes = createIndustryPaperRoutes({
    json: async (_res, payload) => { responsePayload = payload; return true; },
    readBodyJson: async () => ({ background: true, url: "https://arxiv.org/abs/2412.19437" }),
    enqueuePersistedJob: async () => { queued = true; },
    paperWorkflowService: {
      isAnalysisReady: () => false,
      createPaperAnalysis: async () => ({ ok: false })
    }
  });

  assert.equal(await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-papers")), true);
  assert.equal(responsePayload.ok, false);
  assert.equal(responsePayload.retryable, true);
  assert.match(responsePayload.error, /生成服务不可用/);
  assert.equal(queued, false);
});

test("industry paper runtime is ready only when Open Deep Research is enabled", () => {
  const { createIndustryPaperRuntime } = require("../industry-paper/paper-runtime.js");
  const disabledRuntime = createIndustryPaperRuntime({
    appendAuditEvent: async () => {}
  });
  const enabledRuntime = createIndustryPaperRuntime({
    openDeepResearchClient: {
      isEnabled: () => true,
      runResearch: async () => ({ report: "ODR report" })
    },
    appendAuditEvent: async () => {}
  });

  assert.equal(disabledRuntime.analysisService.isEnabled(), false);
  assert.equal(disabledRuntime.workflowService.isAnalysisReady(), false);
  assert.equal(enabledRuntime.analysisService.isEnabled(), true);
  assert.equal(enabledRuntime.workflowService.isAnalysisReady(), true);
});
