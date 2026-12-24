"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const {
  createEntryPresentationContractAdapter
} = require("../server/server-entry-presentation-contract-adapter.js");
const { createMockResponse } = require("./helpers/http.js");

test("production entry presentation routes execute through Content Generation contracts", async () => {
  const calls = [];
  const applicationModuleCatalog = {
    executeContract: async (request) => {
      calls.push(request);
      if (request.name === "content-generation.entry-presentation.status") {
        return { ok: true, entryId: request.message.entryId, status: "ready" };
      }
      return { ok: true, entryId: request.message.entryId, ready: false, jobId: "ppt_job_1" };
    },
    listContributions: () => []
  };
  const router = createApiRouter({
    readBodyJson: async () => ({}),
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    logApi: () => {},
    authService: { requireAuth: async () => ({ username: "tester", role: "admin" }) },
    applicationModuleCatalog,
    entryPresentationJobService: createEntryPresentationContractAdapter({ applicationModuleCatalog }),
    runtimeRefs: {}
  });

  const createResponse = createMockResponse();
  await router.handle(
    { method: "POST", headers: {} },
    createResponse,
    new URL("http://localhost/api/entries/pptx/jobs?entryId=entry_1&force=1")
  );
  const statusResponse = createMockResponse();
  await router.handle(
    { method: "GET", headers: {} },
    statusResponse,
    new URL("http://localhost/api/entries/pptx/status?entryId=entry_1")
  );

  assert.equal(createResponse.statusCode, 202);
  assert.equal(JSON.parse(statusResponse.body).status, "ready");
  assert.deepEqual(calls.map((call) => call.name), [
    "content-generation.entry-presentation.ensure",
    "content-generation.entry-presentation.status"
  ]);
  assert.deepEqual(calls[0].message, {
    entryId: "entry_1",
    options: { reason: "api_force_request", actor: "tester", force: true }
  });
});
