const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { json } = require("../shared/http-utils.js");
const { createMockResponse } = require("./helpers/http.js");

test("api router exposes US company radar status and config", async () => {
  const appState = {};
  const auditEvents = [];
  const router = createApiRouter({
    readBodyJson: async (req) => req.body,
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => ({ entries: [], usCompanyRadar: appState.usCompanyRadar || {} }),
    writeState: async (state) => {
      appState.usCompanyRadar = state.usCompanyRadar;
    },
    appendAuditEvent: async (type, detail) => auditEvents.push({ type, detail }),
    postgresWikiStore: {
      readUsCompanyRecords: async () => [
        {
          id: "us_acme",
          title: "Acme AI",
          type: "US公司",
          summary: "Acme AI 是一家美国公司。",
          investors: "Example Ventures",
          updatedAt: "2026-06-30T00:00:00.000Z",
          usCompanyStorageVersion: 2
        }
      ]
    }
  });

  const configRes = createMockResponse();
  await router.handle({
    method: "POST",
    headers: {},
    body: { usCompanyRadar: { enabled: "1", intervalHours: "6", lookbackDays: "10" } }
  }, configRes, new URL("http://localhost/api/us-company/config"));
  const configPayload = JSON.parse(configRes.body);
  assert.equal(configPayload.ok, true);
  assert.equal(configPayload.config.enabled, "1");
  assert.equal(configPayload.config.intervalHours, "6");

  const statusRes = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, statusRes, new URL("http://localhost/api/us-company/radar/status"));
  const statusPayload = JSON.parse(statusRes.body);
  assert.equal(statusPayload.ok, true);
  assert.equal(statusPayload.config.lookbackDays, "10");
  assert.equal(statusPayload.candidates.length, 1);
  assert.equal(statusPayload.candidates[0].nameEn, "Acme AI");
  assert.equal(statusPayload.candidates[0].status, "published_new");
  assert.equal(statusPayload.candidates[0].syntheticRadarCandidate, true);
  assert.equal(auditEvents.some((event) => event.type === "us_company.radar.config.update"), true);

  const newStatusRes = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, newStatusRes, new URL("http://localhost/api/us-company/radar/status"));
  const newStatusPayload = JSON.parse(newStatusRes.body);
  assert.equal(newStatusPayload.ok, true);
  assert.equal(newStatusPayload.config.lookbackDays, "10");

  appState.usCompanyRadar = {
    ...appState.usCompanyRadar,
    candidates: [
      { id: "raw", nameEn: "Raw AI", status: "discovered" },
      { id: "published", nameEn: "Acme AI", status: "published_new", publishedEntryId: "entry_1", investors: "Example Ventures", updatedAt: "2026-06-30T00:00:00.000Z" },
      { id: "linked", nameEn: "Beta Bio", status: "linked_existing", linkedEntryId: "entry_2", investors: "Bio Capital", updatedAt: "2026-06-29T00:00:00.000Z" }
    ]
  };
  const directoryRes = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, directoryRes, new URL("http://localhost/api/us-company/directory?q=Acme&page=1&pageSize=10"));
  const directoryPayload = JSON.parse(directoryRes.body);
  assert.equal(directoryPayload.ok, true);
  assert.equal(directoryPayload.total, 1);
  assert.match(directoryPayload.items[0].nameEn, /Acme AI/);
  assert.equal(directoryPayload.metrics.total, 1);

  const newDirectoryRes = createMockResponse();
  await router.handle({ method: "GET", headers: {} }, newDirectoryRes, new URL("http://localhost/api/us-company/directory?q=Example&page=1&pageSize=10"));
  const newDirectoryPayload = JSON.parse(newDirectoryRes.body);
  assert.equal(newDirectoryPayload.ok, true);
  assert.equal(newDirectoryPayload.total, 1);
  assert.equal(newDirectoryPayload.items[0].publishedUsCompanyId, "us_acme");

  const actionRes = createMockResponse();
  await router.handle({
    method: "POST",
    headers: {},
    body: { action: "unknown" }
  }, actionRes, new URL("http://localhost/api/us-company/radar/action"));
  const actionPayload = JSON.parse(actionRes.body);
  assert.equal(actionPayload.ok, false);
  assert.equal(actionPayload.error, "未知 US radar 操作");

  const newActionRes = createMockResponse();
  await router.handle({
    method: "POST",
    headers: {},
    body: { action: "unknown" }
  }, newActionRes, new URL("http://localhost/api/us-company/radar/action"));
  const newActionPayload = JSON.parse(newActionRes.body);
  assert.equal(newActionPayload.ok, false);
  assert.equal(newActionPayload.error, "未知 US radar 操作");
});

test("api router enriches a US company radar candidate", async () => {
  const appState = {
    usCompanyRadar: {
      candidates: [{
        id: "candidate_1",
        nameEn: "Acme AI",
        status: "discovered",
        confidence: 0.6,
        sourceUrl: "https://techcrunch.com/acme-ai"
      }],
      runs: []
    }
  };
  const router = createApiRouter({
    readBodyJson: async (req) => req.body,
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => ({ entries: [], usCompanyRadar: appState.usCompanyRadar }),
    writeState: async (state) => {
      appState.usCompanyRadar = state.usCompanyRadar;
    },
    appendAuditEvent: async () => {},
    crawlerService: {
      fetchConfiguredSearchInfo: async () => ({
        urls: ["https://acmeai.com"],
        providers: ["mock"],
        pages: [{
          url: "https://acmeai.com",
          title: "Acme AI",
          rawText: "Acme AI is an AI software platform for enterprise operations. Acme AI is based in San Francisco, CA."
        }]
      })
    }
  });

  const res = createMockResponse();
  await router.handle({
    method: "POST",
    headers: {},
    body: { action: "enrich-candidate", candidateId: "candidate_1" }
  }, res, new URL("http://localhost/api/us-company/radar/action"));
  const payload = JSON.parse(res.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.action, "enrich-candidate");
  assert.equal(payload.candidates[0].status, "enriched");
  assert.equal(payload.candidates[0].website, "https://acmeai.com");
  assert.ok(payload.candidates[0].sourceEvidence.length >= 2);
});

test("api router accepts manual US company discovery before running the scan", async () => {
  let backgroundTask = null;
  let crawlerCalls = 0;
  const router = createApiRouter({
    readBodyJson: async (req) => req.body,
    logApi: () => {},
    json,
    authService: { requireAuth: async () => ({ username: "tester" }) },
    readState: async () => ({ entries: [], usCompanyRadar: { candidates: [], runs: [] } }),
    writeState: async () => {},
    appendAuditEvent: async () => {},
    crawlerService: {
      fetchConfiguredSearchInfo: async () => {
        crawlerCalls += 1;
        return { urls: [], providers: [], pages: [] };
      }
    },
    startBackgroundJob: (jobId, task) => {
      backgroundTask = task;
      return { ok: true, accepted: true, jobId, status: "running" };
    }
  });
  const res = createMockResponse();

  await router.handle({
    method: "POST",
    headers: {},
    body: { action: "scan", actor: "tester" }
  }, res, new URL("http://localhost/api/us-company/radar/action"));

  const payload = JSON.parse(res.body);
  assert.equal(payload.ok, true);
  assert.equal(payload.accepted, true);
  assert.equal(payload.action, "scan");
  assert.match(payload.jobId, /^job_us_company_scan_/);
  assert.equal(typeof backgroundTask, "function");
  assert.equal(crawlerCalls, 0, "the HTTP request must return before discovery begins");
});
