"use strict";

const assert = require("node:assert/strict");
const test = require("node:test");

const {
  createOwnedBatchIngestQueue,
  enabledSchedulers,
  resolveIngestWorkerExecutionConfig,
  resolveIngestWorkerRuntimeUnit
} = require("../scripts/ingest-worker-runtime-unit.js");
const { DEFAULT_JOB_TYPES } = require("../ingest/ingest-worker-job-scheduling-config.js");
const { createProductionRuntimeUnitCatalog } = require("../core/production-runtime-units.js");

test("legacy ingest worker preserves the complete current claim and scheduler scope", () => {
  const selection = resolveIngestWorkerRuntimeUnit();
  assert.equal(selection.mode, "legacy");
  assert.deepEqual(selection.jobTypes, DEFAULT_JOB_TYPES);
  assert.equal(Object.values(selection.schedulers).every(Boolean), true);
  assert.equal(selection.startsSearchServer, true);
});

test("content and maintenance runtime units receive disjoint target job types", () => {
  const content = resolveIngestWorkerRuntimeUnit({ argv: ["--runtime-unit=content-worker"] });
  const maintenance = resolveIngestWorkerRuntimeUnit({ configuredMode: "knowledge-maintenance-worker" });
  assert.deepEqual(content.jobTypes, [
    "ingest-materials",
    "entry-regenerate",
    "meeting-prep",
    "meeting-sum",
    "industry-research-draft-reaudit"
  ]);
  assert.equal(maintenance.jobTypes.includes("entry-search-index"), true);
  assert.equal(maintenance.jobTypes.includes("wiki-lint-research"), true);
  assert.deepEqual(content.jobTypes.filter((type) => maintenance.jobTypes.includes(type)), []);
  const catalog = createProductionRuntimeUnitCatalog();
  const optionalContentJobs = [
    "industry-paper-analysis",
    "industry-prospectus-analysis",
    "entry-presentation-generate"
  ];
  assert.deepEqual(content.jobTypes, catalog.get("content-worker").jobTypes
    .filter((type) => !optionalContentJobs.includes(type)));
  assert.deepEqual(maintenance.jobTypes, catalog.get("knowledge-maintenance-worker").jobTypes);
  assert.equal(maintenance.jobTypes.includes("entry-publication-effects"), true);
  assert.equal(content.startsSearchServer, true);
  assert.equal(maintenance.startsSearchServer, false);
  assert.equal(content.schedulers.factAudit, false);
  assert.equal(maintenance.schedulers.factAudit, true);
  assert.equal(content.schedulers.remediation, false);
  assert.equal(maintenance.schedulers.remediation, true);
  assert.equal(content.schedulers.materialVectorIndexRecovery, false);
  assert.equal(maintenance.schedulers.materialVectorIndexRecovery, true);
});

test("split workers use independent concurrency and default to one slot", () => {
  const values = {
    INGEST_WORKER_POLL_MS: "5000",
    INGEST_WORKER_CONCURRENCY: "2",
    CONTENT_WORKER_POLL_MS: "7000",
    CONTENT_WORKER_CONCURRENCY: "3",
    KNOWLEDGE_MAINTENANCE_JOB_WORKER_POLL_MS: "9000"
  };
  const readValue = (name) => values[name] || "";
  const content = resolveIngestWorkerExecutionConfig({
    selection: { mode: "content-worker" },
    readValue
  });
  const maintenance = resolveIngestWorkerExecutionConfig({
    selection: { mode: "knowledge-maintenance-worker" },
    readValue
  });
  const legacy = resolveIngestWorkerExecutionConfig({
    selection: { mode: "legacy" },
    readValue
  });

  assert.deepEqual(content, { pollMs: 7000, concurrency: 3 });
  assert.deepEqual(maintenance, { pollMs: 9000, concurrency: 1 });
  assert.deepEqual(legacy, { pollMs: 5000, concurrency: 2 });
});

test("split runtime units run only their owned reconciliation schedulers", () => {
  const content = resolveIngestWorkerRuntimeUnit({ argv: ["--runtime-unit=content-worker"] });
  const marker = (name) => ({ name, runIfDue() {} });
  const selected = enabledSchedulers(content, {
    factAudit: marker("fact-audit"),
    remediation: marker("remediation"),
    companyClassification: marker("company"),
    materialVectorIndexRecovery: marker("vector-recovery"),
    industryDraftReaudit: marker("industry"),
    corpusFrontier: marker("corpus"),
    webCorpusFrontier: marker("web")
  });
  assert.deepEqual(selected.map((item) => item.name), ["industry"]);
  assert.throws(() => resolveIngestWorkerRuntimeUnit({ configuredMode: "unknown" }), /Unsupported/);
});

test("content worker claims presentation jobs only after the capability switch", () => {
  const disabled = resolveIngestWorkerRuntimeUnit({ argv: ["--runtime-unit=content-worker"] });
  const enabled = resolveIngestWorkerRuntimeUnit({
    argv: ["--runtime-unit=content-worker"],
    entryPresentationEnabled: true
  });
  assert.equal(disabled.jobTypes.includes("entry-presentation-generate"), false);
  assert.equal(enabled.jobTypes.includes("entry-presentation-generate"), true);
  assert.equal(enabled.capabilities.entryPresentation, true);
  const legacy = resolveIngestWorkerRuntimeUnit({ entryPresentationEnabled: true });
  assert.equal(legacy.jobTypes.includes("entry-presentation-generate"), false);
});

test("maintenance worker cannot inherit content-only capabilities from global switches", () => {
  const maintenance = resolveIngestWorkerRuntimeUnit({
    argv: ["--runtime-unit=knowledge-maintenance-worker"],
    entryPresentationEnabled: true,
    industryDocumentEnabled: true
  });
  assert.deepEqual(maintenance.capabilities, {
    entryPresentation: false,
    industryDocument: false
  });
  assert.equal(maintenance.jobTypes.includes("entry-presentation-generate"), false);
  assert.equal(maintenance.jobTypes.includes("industry-paper-analysis"), false);
  assert.equal(maintenance.jobTypes.includes("industry-prospectus-analysis"), false);
});

test("content worker claims both industry document jobs only after the capability switch", () => {
  const disabled = resolveIngestWorkerRuntimeUnit({ argv: ["--runtime-unit=content-worker"] });
  const enabled = resolveIngestWorkerRuntimeUnit({
    argv: ["--runtime-unit=content-worker"],
    industryDocumentEnabled: true
  });
  assert.equal(disabled.jobTypes.includes("industry-paper-analysis"), false);
  assert.equal(disabled.jobTypes.includes("industry-prospectus-analysis"), false);
  assert.equal(enabled.jobTypes.includes("industry-paper-analysis"), true);
  assert.equal(enabled.jobTypes.includes("industry-prospectus-analysis"), true);
  assert.equal(enabled.capabilities.industryDocument, true);
});

test("only the content runtime starts and stops the batch ingest queue once", async () => {
  const calls = [];
  const owner = createOwnedBatchIngestQueue({
    selection: { mode: "content-worker" },
    isEnabled: () => true,
    loadRuntime: async () => ({
      batchIngestQueue: {
        submitBatch: async () => ({ ok: true }),
        getBatchStatus: async () => ({ ok: true }),
        listRecentBatches: async () => ({ ok: true, batches: [] }),
        start: async () => calls.push("start"),
        stop: async () => calls.push("stop")
      }
    })
  });
  assert.equal(await owner.startIfEnabled(), true);
  assert.equal(await owner.startIfEnabled(), false);
  await owner.stop();
  assert.deepEqual(calls, ["start", "stop"]);

  const legacy = createOwnedBatchIngestQueue({
    selection: { mode: "legacy" },
    isEnabled: () => true,
    loadRuntime: async () => { throw new Error("must not load"); }
  });
  assert.equal(await legacy.startIfEnabled(), false);
});
