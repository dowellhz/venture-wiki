"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");
const { composeApplicationModules } = require("../core/application-composition.js");
const {
  CONTENT_GENERATION_MODULE_CAPABILITIES,
  createContentGenerationModule
} = require("../ingest/module.js");

test("content generation module exposes batch, direct ingest and research contracts", async () => {
  const calls = [];
  const executionContext = { jobId: "job_1" };
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async (message) => { calls.push(["submit", message]); return { ok: true, batchId: "batch_1" }; },
        getBatchStatus: async (batchId) => { calls.push(["status", batchId]); return { ok: true, batchId }; },
        listRecentBatches: async (limit) => { calls.push(["recent", limit]); return { ok: true, batches: [] }; }
      },
      [CONTENT_GENERATION_MODULE_CAPABILITIES.INGEST_PORT]: {
        ingestMaterials: async (message, context) => {
          calls.push(["ingest", message, context]);
          return { ok: true, entryId: "entry_1" };
        },
        researchCompany: async (message) => {
          calls.push(["research", message]);
          return { ok: true };
        }
      }
    },
    modules: [createContentGenerationModule()]
  });

  await catalog.executeContract({
    kind: "command", name: "content-generation.batch.submit", version: 1,
    message: { companyNames: ["示例公司"] }
  });
  await catalog.executeContract({
    kind: "query", name: "content-generation.batch.status", version: 1,
    message: { batchId: "batch_1" }
  });
  await catalog.executeContract({
    kind: "query", name: "content-generation.batch.recent", version: 1,
    message: { limit: "5" }
  });
  await catalog.executeContract({
    kind: "command", name: "content-generation.ingest-materials", version: 1,
    message: { companyName: "示例公司" }, context: executionContext
  });
  await catalog.executeContract({
    kind: "command", name: "content-generation.company-research", version: 1,
    message: { companyName: "示例公司" }
  });

  assert.deepEqual(calls, [
    ["submit", { companyNames: ["示例公司"] }],
    ["status", "batch_1"],
    ["recent", "5"],
    ["ingest", { companyName: "示例公司" }, executionContext],
    ["research", { companyName: "示例公司" }]
  ]);
});

test("content generation module fails closed when direct ingest capability is absent", async () => {
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      }
    },
    modules: [createContentGenerationModule()]
  });

  const ingest = await catalog.executeContract({
    kind: "command", name: "content-generation.ingest-materials", version: 1, message: {}
  });
  const research = await catalog.executeContract({
    kind: "command", name: "content-generation.company-research", version: 1, message: {}
  });

  assert.equal(ingest.ok, false);
  assert.equal(ingest.unavailable, true);
  assert.equal(research.ok, false);
  assert.equal(research.unavailable, true);
});

test("content generation module fails closed when the queue port is incomplete", async () => {
  await assert.rejects(composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: { submitBatch: async () => ({ ok: true }) }
    },
    modules: [createContentGenerationModule()]
  }), /getBatchStatus/);
});

test("content generation module rejects incomplete direct ingest ports", async () => {
  const queue = {
    submitBatch: async () => ({ ok: true }),
    getBatchStatus: async () => ({ ok: true }),
    listRecentBatches: async () => ({ ok: true, batches: [] })
  };
  await assert.rejects(composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: queue,
      [CONTENT_GENERATION_MODULE_CAPABILITIES.INGEST_PORT]: {
        researchCompany: async () => ({ ok: true })
      }
    },
    modules: [createContentGenerationModule()]
  }), /ingestMaterials/);
  await assert.rejects(composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: queue,
      [CONTENT_GENERATION_MODULE_CAPABILITIES.INGEST_PORT]: {
        ingestMaterials: async () => ({ ok: true })
      }
    },
    modules: [createContentGenerationModule()]
  }), /researchCompany/);
});

test("content generation module owns industry paper and prospectus contracts", async () => {
  const calls = [];
  const context = { jobId: "job_document" };
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      },
      [CONTENT_GENERATION_MODULE_CAPABILITIES.INDUSTRY_DOCUMENT_PORT]: {
        createPaperAnalysis: async (...args) => { calls.push(["paper-create", ...args]); return { ok: true }; },
        retryPaperAnalysis: async (...args) => { calls.push(["paper-retry", ...args]); return { ok: true }; },
        preparePaperPayload: async (...args) => { calls.push(["paper-prepare", ...args]); return { ok: true }; },
        readPaper: async (...args) => { calls.push(["paper-read", ...args]); return { ok: true }; },
        isPaperAnalysisReady: async () => { calls.push(["paper-ready"]); return true; },
        createProspectusAnalysis: async (...args) => { calls.push(["prospectus-create", ...args]); return { ok: true }; },
        retryProspectusAnalysis: async (...args) => { calls.push(["prospectus-retry", ...args]); return { ok: true }; },
        prepareProspectusPayload: async (...args) => { calls.push(["prospectus-prepare", ...args]); return { ok: true }; },
        readProspectus: async (...args) => { calls.push(["prospectus-read", ...args]); return { ok: true }; }
      }
    },
    modules: [createContentGenerationModule()]
  });

  await catalog.executeContract({ kind: "command", name: "content-generation.industry-paper.create", version: 1, message: { id: "paper_1" }, context });
  await catalog.executeContract({ kind: "command", name: "content-generation.industry-paper.retry", version: 1, message: { paperId: "paper_1", payload: { retry: true } }, context });
  await catalog.executeContract({ kind: "command", name: "content-generation.industry-paper.prepare", version: 1, message: { id: "paper_1" } });
  await catalog.executeContract({ kind: "query", name: "content-generation.industry-paper.read", version: 1, message: { paperId: "paper_1" } });
  await catalog.executeContract({ kind: "query", name: "content-generation.industry-paper.readiness", version: 1, message: {} });
  await catalog.executeContract({ kind: "command", name: "content-generation.industry-prospectus.create", version: 1, message: { id: "prospectus_1" }, context });
  await catalog.executeContract({ kind: "command", name: "content-generation.industry-prospectus.retry", version: 1, message: { prospectusId: "prospectus_1", payload: { retry: true } }, context });
  await catalog.executeContract({ kind: "command", name: "content-generation.industry-prospectus.prepare", version: 1, message: { id: "prospectus_1" } });
  await catalog.executeContract({ kind: "query", name: "content-generation.industry-prospectus.read", version: 1, message: { prospectusId: "prospectus_1" } });

  assert.deepEqual(calls, [
    ["paper-create", { id: "paper_1" }, context],
    ["paper-retry", "paper_1", { retry: true }, context],
    ["paper-prepare", { id: "paper_1" }],
    ["paper-read", "paper_1"],
    ["paper-ready"],
    ["prospectus-create", { id: "prospectus_1" }, context],
    ["prospectus-retry", "prospectus_1", { retry: true }, context],
    ["prospectus-prepare", { id: "prospectus_1" }],
    ["prospectus-read", "prospectus_1"]
  ]);
});

test("content generation industry document contracts fail closed without their port", async () => {
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      }
    },
    modules: [createContentGenerationModule()]
  });
  const createResult = await catalog.executeContract({
    kind: "command", name: "content-generation.industry-paper.create", version: 1, message: {}
  });
  const readiness = await catalog.executeContract({
    kind: "query", name: "content-generation.industry-paper.readiness", version: 1, message: {}
  });

  assert.equal(createResult.ok, false);
  assert.equal(createResult.unavailable, true);
  assert.equal(readiness, false);
});

test("content generation module owns meeting summary commands and queries", async () => {
  const calls = [];
  const context = { jobId: "job_meeting" };
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      },
      [CONTENT_GENERATION_MODULE_CAPABILITIES.MEETING_SUM_PORT]: {
        generate: async (...args) => { calls.push(["generate", ...args]); return { ok: true }; },
        read: async (...args) => { calls.push(["read", ...args]); return { id: args[0] }; },
        readByRequestId: async (...args) => { calls.push(["read-request", ...args]); return { id: args[0] }; },
        listVersions: async (...args) => { calls.push(["versions", ...args]); return []; },
        renderPdf: async (...args) => { calls.push(["pdf", ...args]); return { ok: true }; }
      }
    },
    modules: [createContentGenerationModule()]
  });

  await catalog.executeContract({ kind: "command", name: "content-generation.meeting-sum.generate", version: 1, message: { requestId: "meeting_1" }, context });
  await catalog.executeContract({ kind: "query", name: "content-generation.meeting-sum.read", version: 1, message: { requestId: "meeting_1" } });
  await catalog.executeContract({ kind: "query", name: "content-generation.meeting-sum.read-by-request-id", version: 1, message: { requestId: "job_1" } });
  await catalog.executeContract({ kind: "query", name: "content-generation.meeting-sum.versions", version: 1, message: { requestId: "meeting_1", options: { limit: 5 } } });
  await catalog.executeContract({ kind: "query", name: "content-generation.meeting-sum.render-pdf", version: 1, message: { requestId: "meeting_1" } });

  assert.deepEqual(calls, [
    ["generate", { requestId: "meeting_1" }, context],
    ["read", "meeting_1"],
    ["read-request", "job_1"],
    ["versions", "meeting_1", { limit: 5 }],
    ["pdf", "meeting_1"]
  ]);
});

test("content generation meeting summary contracts fail closed without their port", async () => {
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      }
    },
    modules: [createContentGenerationModule()]
  });
  const result = await catalog.executeContract({
    kind: "query", name: "content-generation.meeting-sum.read", version: 1,
    message: { requestId: "meeting_1" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.unavailable, true);
});

test("content generation module owns meeting prep commands and queries", async () => {
  const calls = [];
  const context = { jobId: "job_prep", signal: new AbortController().signal };
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      },
      [CONTENT_GENERATION_MODULE_CAPABILITIES.MEETING_PREP_PORT]: {
        parseRequest: async (...args) => { calls.push(["parse", ...args]); return { ok: true }; },
        generate: async (...args) => { calls.push(["generate", ...args]); return { ok: true }; },
        getLatest: async (...args) => { calls.push(["read", ...args]); return { id: args[0] }; },
        listByCompany: async (...args) => { calls.push(["list", ...args]); return []; },
        renderBriefPdf: async (...args) => { calls.push(["pdf", ...args]); return { ok: true }; }
      }
    },
    modules: [createContentGenerationModule()]
  });

  await catalog.executeContract({
    kind: "command", name: "content-generation.meeting-prep.parse-request", version: 1,
    message: { text: "研究示例公司" }, context
  });
  await catalog.executeContract({
    kind: "command", name: "content-generation.meeting-prep.generate", version: 1,
    message: { request: { requestId: "prep_1" } }, context
  });
  await catalog.executeContract({
    kind: "query", name: "content-generation.meeting-prep.read", version: 1,
    message: { briefId: "brief_1" }
  });
  await catalog.executeContract({
    kind: "query", name: "content-generation.meeting-prep.list-by-company", version: 1,
    message: { companyId: "company_1", options: { limit: 3 } }
  });
  await catalog.executeContract({
    kind: "query", name: "content-generation.meeting-prep.render-pdf", version: 1,
    message: { brief: { id: "brief_1" } }
  });

  assert.deepEqual(calls, [
    ["parse", "研究示例公司", context],
    ["generate", { requestId: "prep_1" }, context],
    ["read", "brief_1"],
    ["list", "company_1", { limit: 3 }],
    ["pdf", { id: "brief_1" }]
  ]);
});

test("content generation meeting prep contracts fail closed without their port", async () => {
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      }
    },
    modules: [createContentGenerationModule()]
  });
  const result = await catalog.executeContract({
    kind: "command", name: "content-generation.meeting-prep.generate", version: 1,
    message: { request: {} }
  });

  assert.equal(result.ok, false);
  assert.equal(result.unavailable, true);
});

test("content generation module rejects incomplete meeting prep ports", async () => {
  await assert.rejects(composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      },
      [CONTENT_GENERATION_MODULE_CAPABILITIES.MEETING_PREP_PORT]: {
        parseRequest: async () => ({ ok: true }),
        generate: async () => ({ ok: true }),
        getLatest: async () => null,
        listByCompany: async () => []
      }
    },
    modules: [createContentGenerationModule()]
  }), /renderBriefPdf/);
});

test("content generation module owns entry presentation commands and queries", async () => {
  const calls = [];
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      },
      [CONTENT_GENERATION_MODULE_CAPABILITIES.PRESENTATION_PORT]: {
        ensurePresentation: async (...args) => { calls.push(["ensure", ...args]); return { ok: true }; },
        invalidateEntry: async (...args) => { calls.push(["invalidate", ...args]); return { ok: true }; },
        readPresentationStatus: async (...args) => { calls.push(["status", ...args]); return { ok: true }; },
        readPresentationDownload: async (...args) => { calls.push(["download", ...args]); return { ok: true }; }
      }
    },
    modules: [createContentGenerationModule()]
  });

  await catalog.executeContract({ kind: "command", name: "content-generation.entry-presentation.ensure", version: 1, message: { entryId: "entry_1", options: { force: true } } });
  await catalog.executeContract({ kind: "command", name: "content-generation.entry-presentation.invalidate", version: 1, message: { entryId: "entry_1", reason: "entry_deleted" } });
  await catalog.executeContract({ kind: "query", name: "content-generation.entry-presentation.status", version: 1, message: { entryId: "entry_1" } });
  await catalog.executeContract({ kind: "query", name: "content-generation.entry-presentation.download", version: 1, message: { entryId: "entry_1" } });

  assert.deepEqual(calls, [
    ["ensure", "entry_1", { force: true }],
    ["invalidate", "entry_1", "entry_deleted"],
    ["status", "entry_1"],
    ["download", "entry_1"]
  ]);
});

test("content generation entry presentation contracts fail closed without their port", async () => {
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] })
      }
    },
    modules: [createContentGenerationModule()]
  });
  const result = await catalog.executeContract({
    kind: "query", name: "content-generation.entry-presentation.status", version: 1,
    message: { entryId: "entry_1" }
  });

  assert.equal(result.ok, false);
  assert.equal(result.unavailable, true);
});

test("content generation module rejects incomplete presentation ports", async () => {
  const queue = {
    submitBatch: async () => ({ ok: true }),
    getBatchStatus: async () => ({ ok: true }),
    listRecentBatches: async () => ({ ok: true, batches: [] })
  };
  await assert.rejects(composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: queue,
      [CONTENT_GENERATION_MODULE_CAPABILITIES.PRESENTATION_PORT]: {
        ensurePresentation: async () => ({ ok: true }),
        invalidateEntry: async () => ({ ok: true }),
        readPresentationStatus: async () => ({ ok: true })
      }
    },
    modules: [createContentGenerationModule()]
  }), /readPresentationDownload/);
});

test("content generation module contributes the batch worker only for a lifecycle queue", async () => {
  const calls = [];
  const catalog = await composeApplicationModules({
    capabilities: {
      [CONTENT_GENERATION_MODULE_CAPABILITIES.BATCH_QUEUE]: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] }),
        start: async () => calls.push("start"),
        stop: async () => calls.push("stop")
      }
    },
    modules: [createContentGenerationModule()]
  });
  const service = catalog.getCapability(CONTENT_GENERATION_MODULE_CAPABILITIES.SERVICE);

  await service.startBatchWorker();
  await service.stopBatchWorker();

  assert.deepEqual(calls, ["start", "stop"]);
  assert.equal(catalog.listContributions("workers")[0].value.name, "content-generation.batch-ingest");
});
