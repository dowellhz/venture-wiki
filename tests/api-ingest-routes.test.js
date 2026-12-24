const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");

test("api router defers radar background ingest when radar queue is full", async () => {
  let enqueueCalled = false;
  const audits = [];
  const router = createApiRouter({
    readBodyJson: async () => ({
      background: true,
      jobId: "job_financing_radar_new",
      uploader: "融资雷达后台",
      channel: "融资雷达",
      companyName: "新雷达公司"
    }),
    readState: async () => ({ jobs: [] }),
    appendAuditEvent: async (type, detail) => audits.push({ type, detail }),
    authService: { requireAuth: async () => ({ username: "system-worker" }) },
    enqueuePersistedJob: async () => {
      enqueueCalled = true;
      return { ok: true, queued: true };
    },
    postgresWikiStore: {
      isEnabled: () => true,
      readIngestJobSummaries: async () => [{
        id: "job_financing_radar_existing",
        type: "ingest-materials",
        status: "running",
        payload: { uploader: "融资雷达后台", channel: "融资雷达", companyName: "已有雷达公司" }
      }]
    },
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/ingest-materials"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.deferred, true);
  assert.equal(payload.status, "deferred");
  assert.equal(enqueueCalled, false);
  assert.equal(audits[0].type, "financing.radar.ingest.deferred");
});

test("api router runs synchronous ingest through ingest service contract", async () => {
  let ingestPayload = null;
  const router = createApiRouter({
    readBodyJson: async () => ({ companyName: "测试公司", uploader: "测试用户" }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    runCancelableJob: async (_jobId, run) => run({ jobId: "job_test" }),
    ingestService: {
      ingestMaterials: async (payload) => {
        ingestPayload = payload;
        return { ok: true, entryId: "entry_1", updatedExisting: false };
      }
    },
    readState: async () => ({ entries: [{ id: "entry_1", title: "测试公司", type: "公司" }] }),
    readClientState: async () => ({ entries: [{ id: "entry_1", title: "测试公司" }] }),
    entryWorkflowService: {},
    appendAuditEvent: async () => {},
    postgresWikiStore: {
      readEntryById: async (entryId) => ({ id: entryId, title: "测试公司", type: "公司" }),
      writeEntryRecord: async () => ({ ok: true })
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/ingest-materials"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.ok, true);
  assert.equal(payload.entryId, "entry_1");
  assert.equal(ingestPayload.companyName, "测试公司");
  assert.equal(ingestPayload.versionSource, "ingest");
  assert.equal(payload.researchGraph, undefined);
});

test("api router enqueues background ingest without running ingest service", async () => {
  let queued = null;
  const router = createApiRouter({
    readBodyJson: async () => ({ background: true, jobId: "job_ingest_1", companyName: "后台公司" }),
    logApi: () => {},
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    authService: { requireAuth: async () => ({ username: "tester" }) },
    enqueuePersistedJob: async (jobId, job) => {
      queued = { jobId, job };
      return { ok: true, queued: true, jobId };
    },
    ingestService: {
      ingestMaterials: async () => {
        throw new Error("ingest service should not run for queued background jobs");
      }
    }
  });
  const res = createMockResponse();

  await router.handle({ method: "POST", headers: {} }, res, new URL("http://localhost/api/ingest-materials"));

  const payload = JSON.parse(res.body);
  assert.equal(res.statusCode, 200);
  assert.equal(payload.queued, true);
  assert.equal(queued.jobId, "job_ingest_1");
  assert.equal(queued.job.type, "ingest-materials");
  assert.equal(queued.job.payload.companyName, "后台公司");
});
