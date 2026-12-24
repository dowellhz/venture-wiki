"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");

test("production API routes execute paper and prospectus work through Content Generation contracts", async () => {
  const calls = [];
  let body = { paperId: "paper_1", title: "示例论文" };
  const router = createApiRouter({
    readBodyJson: async () => body,
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    logApi: () => {},
    authService: { requireAuth: async () => ({ username: "tester" }) },
    runCancelableJob: async (_jobId, run) => run({ jobId: "job_contract" }),
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        if (request.name === "content-generation.industry-paper.readiness") return true;
        return { ok: true, contract: request.name };
      },
      listContributions: () => []
    },
    runtimeRefs: {}
  });

  const paperResponse = createMockResponse();
  await router.handle(
    { method: "POST", headers: {} },
    paperResponse,
    new URL("http://localhost/api/industry-papers")
  );
  body = { prospectusId: "prospectus_1", companyName: "示例公司" };
  const prospectusResponse = createMockResponse();
  await router.handle(
    { method: "POST", headers: {} },
    prospectusResponse,
    new URL("http://localhost/api/industry-prospectuses")
  );

  assert.equal(
    JSON.parse(paperResponse.body).contract,
    "content-generation.industry-paper.create"
  );
  assert.equal(
    JSON.parse(prospectusResponse.body).contract,
    "content-generation.industry-prospectus.create"
  );
  assert.deepEqual(calls.map((call) => call.name), [
    "content-generation.industry-paper.readiness",
    "content-generation.industry-paper.create",
    "content-generation.industry-prospectus.create"
  ]);
  assert.equal(calls[1].context.jobId, "job_contract");
  assert.equal(calls[2].context.jobId, "job_contract");
});
