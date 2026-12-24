"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createMeetingPrepContractAdapter
} = require("../server/server-meeting-prep-contract-adapter.js");

test("meeting prep adapter maps workflow methods to Content Generation contracts", async () => {
  const calls = [];
  const adapter = createMeetingPrepContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return { ok: true }; }
    }
  });
  const context = { jobId: "job_prep" };

  await adapter.parse("研究示例公司", context);
  await adapter.generate({ requestId: "prep_1" }, context);
  await adapter.getLatest("brief_1");
  await adapter.listByCompany("company_1", { limit: 3 });
  await adapter.renderBriefPdf({ id: "brief_1" });

  assert.deepEqual(calls.map(({ kind, name }) => ({ kind, name })), [
    { kind: "command", name: "content-generation.meeting-prep.parse-request" },
    { kind: "command", name: "content-generation.meeting-prep.generate" },
    { kind: "query", name: "content-generation.meeting-prep.read" },
    { kind: "query", name: "content-generation.meeting-prep.list-by-company" },
    { kind: "query", name: "content-generation.meeting-prep.render-pdf" }
  ]);
  assert.deepEqual(calls[0].message, { text: "研究示例公司" });
  assert.equal(calls[0].context, context);
  assert.deepEqual(calls[1].message, { request: { requestId: "prep_1" } });
  assert.deepEqual(calls[3].message, { companyId: "company_1", options: { limit: 3 } });
  assert.deepEqual(calls[4].message, { brief: { id: "brief_1" } });
  assert.equal(calls.every((call) => call.version === 1), true);
});

test("meeting prep adapter requires an application module catalog", () => {
  assert.throws(() => createMeetingPrepContractAdapter(), /catalog is required/);
});
