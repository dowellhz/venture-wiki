"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createIndustryDocumentContractAdapter
} = require("../server/server-industry-document-contract-adapter.js");

test("industry document adapter maps workflow ports to versioned Content Generation contracts", async () => {
  const calls = [];
  const adapter = createIndustryDocumentContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => { calls.push(request); return { ok: true }; }
    }
  });
  const context = { jobId: "job_1" };

  await adapter.paperWorkflowService.createPaperAnalysis({ id: "paper_1" }, context);
  await adapter.paperWorkflowService.retryPaperAnalysis("paper_1", { retry: true }, context);
  await adapter.paperWorkflowService.jobPayloadService.prepare({ id: "paper_1" });
  await adapter.paperWorkflowService.readPaper("paper_1");
  await adapter.paperWorkflowService.isAnalysisReady();
  await adapter.prospectusWorkflowService.createProspectusAnalysis({ id: "prospectus_1" }, context);
  await adapter.prospectusWorkflowService.retryProspectusAnalysis(
    "prospectus_1", { retry: true }, context
  );
  await adapter.prospectusWorkflowService.jobPayloadService.prepare({ id: "prospectus_1" });
  await adapter.prospectusWorkflowService.readProspectus("prospectus_1");

  assert.deepEqual(calls.map(({ kind, name, version }) => ({ kind, name, version })), [
    command("content-generation.industry-paper.create"),
    command("content-generation.industry-paper.retry"),
    command("content-generation.industry-paper.prepare"),
    query("content-generation.industry-paper.read"),
    query("content-generation.industry-paper.readiness"),
    command("content-generation.industry-prospectus.create"),
    command("content-generation.industry-prospectus.retry"),
    command("content-generation.industry-prospectus.prepare"),
    query("content-generation.industry-prospectus.read")
  ]);
  assert.equal(calls[0].context, context);
  assert.deepEqual(calls[1].message, { paperId: "paper_1", payload: { retry: true } });
  assert.deepEqual(calls[6].message, {
    prospectusId: "prospectus_1",
    payload: { retry: true }
  });
});

test("industry document adapter requires an application module catalog", () => {
  assert.throws(() => createIndustryDocumentContractAdapter(), /catalog is required/);
});

function command(name) {
  return { kind: "command", name, version: 1 };
}

function query(name) {
  return { kind: "query", name, version: 1 };
}
