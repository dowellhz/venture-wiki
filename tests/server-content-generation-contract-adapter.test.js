"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const {
  createContentGenerationContractAdapter
} = require("../server/server-content-generation-contract-adapter.js");

test("Content Generation adapter maps batch, ingest and research to versioned contracts", async () => {
  const calls = [];
  const adapter = createContentGenerationContractAdapter({
    applicationModuleCatalog: {
      executeContract: async (request) => {
        calls.push(request);
        return { ok: true };
      }
    }
  });
  const context = { jobId: "job_1", signal: new AbortController().signal };

  await adapter.submitBatch({ items: [{ companyName: "示例公司" }] });
  await adapter.getBatchStatus("batch_1");
  await adapter.listRecentBatches(10);
  await adapter.ingestMaterials({ companyName: "示例公司" }, context);
  await adapter.researchCompany({ companyName: "示例公司" });

  assert.deepEqual(calls, [
    {
      kind: "command",
      name: "content-generation.batch.submit",
      version: 1,
      message: { items: [{ companyName: "示例公司" }] },
      context: undefined
    },
    {
      kind: "query",
      name: "content-generation.batch.status",
      version: 1,
      message: { batchId: "batch_1" }
    },
    {
      kind: "query",
      name: "content-generation.batch.recent",
      version: 1,
      message: { limit: 10 }
    },
    {
      kind: "command",
      name: "content-generation.ingest-materials",
      version: 1,
      message: { companyName: "示例公司" },
      context
    },
    {
      kind: "command",
      name: "content-generation.company-research",
      version: 1,
      message: { companyName: "示例公司" },
      context: undefined
    }
  ]);
});

test("Content Generation adapter fails closed without the module catalog", () => {
  assert.throws(() => createContentGenerationContractAdapter(), /catalog is required/);
});
