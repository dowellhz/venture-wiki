"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createIndustryProspectusRoutes } = require("../routes/industry-prospectus-routes.js");

test("industry prospectus routes enqueue persistent analysis and expose read/retry", async () => {
  const calls = [];
  let response = null;
  const routes = createIndustryProspectusRoutes({
    json: async (_res, payload) => { response = payload; return true; },
    readBodyJson: async () => ({ jobId: "job_prospectus", background: true, companyName: "基流科技", url: "https://example.com/filing.pdf" }),
    enqueuePersistedJob: async (jobId, metadata) => {
      calls.push(["enqueue", jobId, metadata]);
      return { ok: true, accepted: true, jobId, status: "queued" };
    },
    prospectusWorkflowService: {
      readProspectus: async (id) => ({ ok: true, prospectus: { id } }),
      retryProspectusAnalysis: async (id, payload) => { calls.push(["retry", id, payload]); return { ok: true, prospectusId: id }; }
    }
  });

  assert.equal(await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-prospectuses")), true);
  assert.equal(response.accepted, true);
  assert.equal(calls[0][2].type, "industry-prospectus-analysis");
  assert.match(calls[0][2].payload.prospectusId, /^prospectus_job_/u);

  assert.equal(await routes.handle({ method: "GET" }, {}, new URL("http://x/api/industry-prospectuses/prospectus_1")), true);
  assert.equal(response.prospectus.id, "prospectus_1");

  const syncRoutes = createIndustryProspectusRoutes({
    json: async (_res, payload) => { response = payload; return true; },
    readBodyJson: async () => ({ companyName: "基流科技" }),
    runCancelableJob: async (_jobId, run) => run({}),
    prospectusWorkflowService: {
      retryProspectusAnalysis: async (id, payload) => { calls.push(["retry", id, payload]); return { ok: true, prospectusId: id }; }
    }
  });
  assert.equal(await syncRoutes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-prospectuses/prospectus_1/retry")), true);
  assert.equal(calls.at(-1)[0], "retry");
});

test("industry prospectus routes stage uploaded PDF before persistent enqueue", async () => {
  let response = null;
  let queuedPayload = null;
  const routes = createIndustryProspectusRoutes({
    json: async (_res, payload) => { response = payload; return true; },
    readBodyJson: async () => ({
      jobId: "job_staged_prospectus",
      background: true,
      filename: "momenta.pdf",
      dataBase64: "large-inline-pdf"
    }),
    jobPayloadService: {
      prepare: async (payload) => ({
        ok: true,
        payload: {
          ...payload,
          dataBase64: "",
          stagedPath: "/archive/momenta.pdf",
          pdfRef: "/archive/momenta.pdf"
        }
      })
    },
    enqueuePersistedJob: async (_jobId, metadata) => {
      queuedPayload = metadata.payload;
      return { ok: true, accepted: true, status: "queued" };
    },
    prospectusWorkflowService: {}
  });

  assert.equal(await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-prospectuses")), true);
  assert.equal(response.accepted, true);
  assert.equal(queuedPayload.dataBase64, "");
  assert.equal(queuedPayload.stagedPath, "/archive/momenta.pdf");
  assert.match(queuedPayload.prospectusId, /^prospectus_job_/u);
});

test("industry prospectus routes deduplicate different client job ids for the same document", async () => {
  const queued = [];
  const payloads = [
    { jobId: "client_job_1", background: true, url: "https://example.com/filing.pdf?utm_source=mail" },
    { jobId: "client_job_2", background: true, url: "https://example.com/filing.pdf" }
  ];
  const routes = createIndustryProspectusRoutes({
    json: async () => true,
    readBodyJson: async () => payloads.shift(),
    enqueuePersistedJob: async (jobId, metadata) => {
      queued.push({ jobId, metadata });
      return { ok: true, accepted: true, jobId, status: "queued" };
    },
    prospectusWorkflowService: {}
  });

  await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-prospectuses"));
  await routes.handle({ method: "POST" }, {}, new URL("http://x/api/industry-prospectuses"));

  assert.equal(queued[0].jobId, queued[1].jobId);
  assert.equal(queued[0].metadata.payload.prospectusId, queued[1].metadata.payload.prospectusId);
  assert.notEqual(queued[0].jobId, "client_job_1");
});
