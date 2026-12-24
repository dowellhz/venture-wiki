"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { createApiRouter } = require("../routes/api-router.js");
const { createMockResponse } = require("./helpers/http.js");

test("production meeting summary routes execute through Content Generation contracts", async () => {
  const calls = [];
  const router = createApiRouter({
    readBodyJson: async () => ({ requestId: "meeting_1", filename: "meeting.mp3" }),
    json: (res, payload, status = 200) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(payload));
    },
    logApi: () => {},
    authService: { requireAuth: async () => ({ username: "tester" }) },
    runCancelableJob: async (_jobId, run) => run({ jobId: "job_meeting" }),
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        if (request.name === "content-generation.meeting-sum.read") {
          return { id: request.message.requestId, content: "纪要" };
        }
        if (request.name === "content-generation.meeting-sum.versions") return [{ versionNo: 1 }];
        return { ok: true, requestId: request.message.requestId };
      },
      listContributions: () => []
    },
    runtimeRefs: {}
  });

  const generateResponse = createMockResponse();
  await router.handle(
    { method: "POST", headers: {} },
    generateResponse,
    new URL("http://localhost/api/meeting-sums")
  );
  const readResponse = createMockResponse();
  await router.handle(
    { method: "GET", headers: {} },
    readResponse,
    new URL("http://localhost/api/meeting-sums/meeting_1")
  );
  const versionsResponse = createMockResponse();
  await router.handle(
    { method: "GET", headers: {} },
    versionsResponse,
    new URL("http://localhost/api/meeting-sums/meeting_1/versions?limit=5")
  );

  assert.equal(JSON.parse(generateResponse.body).requestId, "meeting_1");
  assert.equal(JSON.parse(readResponse.body).report.content, "纪要");
  assert.equal(JSON.parse(versionsResponse.body).versions[0].versionNo, 1);
  assert.deepEqual(calls.map((call) => call.name), [
    "content-generation.meeting-sum.generate",
    "content-generation.meeting-sum.read",
    "content-generation.meeting-sum.versions"
  ]);
  assert.equal(calls[0].context.jobId, "job_meeting");
  assert.deepEqual(calls[2].message.options, { limit: "5" });
});
