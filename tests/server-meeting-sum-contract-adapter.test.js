"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMeetingSumContractAdapter
} = require("../server/server-meeting-sum-contract-adapter.js");

test("meeting summary adapter maps runtime methods to Content Generation contracts", async () => {
  const calls = [];
  const adapter = createMeetingSumContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return { ok: true }; }
    }
  });
  const context = { jobId: "job_meeting" };

  await adapter.generate({ requestId: "meeting_1" }, context);
  await adapter.read("meeting_1");
  await adapter.readByRequestId("job_1");
  await adapter.listVersions("meeting_1", { limit: 5 });
  await adapter.renderPdf("meeting_1");

  assert.deepEqual(calls.map(({ kind, name }) => ({ kind, name })), [
    { kind: "command", name: "content-generation.meeting-sum.generate" },
    { kind: "query", name: "content-generation.meeting-sum.read" },
    { kind: "query", name: "content-generation.meeting-sum.read-by-request-id" },
    { kind: "query", name: "content-generation.meeting-sum.versions" },
    { kind: "query", name: "content-generation.meeting-sum.render-pdf" }
  ]);
  assert.equal(calls[0].context, context);
  assert.deepEqual(calls[2].message, { requestId: "job_1" });
  assert.deepEqual(calls[3].message, { requestId: "meeting_1", options: { limit: 5 } });
});

test("meeting summary adapter requires an application module catalog", () => {
  assert.throws(() => createMeetingSumContractAdapter(), /catalog is required/);
});
