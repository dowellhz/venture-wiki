"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintRemediationRuntime } = require("../scripts/wiki-lint-remediation-runtime.js");
const { createIngestWorkerService } = require("../ingest/ingest-worker-service.js");
const { createIngestWorkerSchedulingService } = require("../ingest/ingest-worker-scheduling-service.js");
const { resolveWorkerJobPriority } = require("../ingest/ingest-worker-job-runtime.js");
const { remediationInputRevision, REMEDIATION_JOB_TYPE: type } = require("../quality/wiki-lint-remediation-queue-policy.js");
const { createPatchInputBinding } = require("../quality/wiki-lint-patch-input-binding.js");

test("worker routes durable repair through runtime config, original budget, capabilities and fenced outcome", async () => {
  const snapshot = { entry: { id: "e", type: "公司", status: "已发布", summary: "old", sourceIds: ["s"] },
    finding: { id: "f", targetType: "entry", targetId: "e", category: "thin_company_intro", status: "open" }, sources: [{ id: "s", parsedText: "evidence" }] };
  const job = { id: "j", type, payload: { entryId: "e", findingId: "f", targetField: "summary", businessTaskId: "original",
    inputRevision: remediationInputRevision({ ...snapshot, targetField: "summary" }), retryDeadline: new Date(Date.now() + 60000).toISOString() } };
  let record;
  let requests = 0;
  let runtimeLoads = 0;
  let at = Date.now();
  const checkpoint = async () => ({ ok: true });
  const context = { executionLease: { jobId: "j", leaseId: "owner" }, checkpoint, checkpointData: { wikiLintResearch: {} }, researchConfigRevision: "untrusted" };
  const store = { readRemediationSnapshot: async () => snapshot, readRemediationResult: async () => record,
    persistRemediationResult: async input => {
      assert.equal(input.executionLease.leaseId, "owner");
      assert.equal(input.entry.summary, "generated body");
      record = { version: 1, jobId: "j", entryId: "e", findingId: "f", targetField: "summary", requestRevision: job.payload.inputRevision, inputRevision: "b".repeat(64), outcome: input.outcome };
      return { ok: true, record };
    } };
  const service = createWikiLintRemediationRuntime({ store,
    now: () => at,
    getResearchRuntime: () => { assert.equal(++runtimeLoads, 1, "replay does not load unavailable research configuration");
      return { crawlerService: { marker: "actual" }, checkpointRevision: "actual-config" }; },
    createResearchService: ({ crawlerService }) => { assert.equal(crawlerService.marker, "actual"); return { researchPlan: async (_plan, ctx) => {
      assert.equal(ctx.researchConfigRevision, "actual-config"); assert.equal(ctx.checkpoint, checkpoint);
      assert.equal(ctx.radarBusinessTaskId, "original"); return { ok: true, bundle: { sources: [] } };
    } }; },
    budgetRuntime: { prepareRemediation: async (task, ctx) => { assert.equal(task.id, "j"); return { ok: true, context: { ...ctx, modelCallBudget: {}, radarBusinessTaskId: "original" } }; } },
    patchGeneratorService: { generatePatch: async (_plan, bundle, ctx) => { requests++; return { ok: true, quality: { passed: true, decision: "auto_apply" },
      patch: { targetId: "e", operations: [{ op: "set", path: "summary", after: "generated body" }], inputBinding: createPatchInputBinding(ctx.entry, bundle, ctx.sources) } }; } } });
  const worker = createIngestWorkerService({ lifecycle: {}, persistentJobStore: {}, wikiLintRemediationJobService: service,
    ingestService: { ingestMaterials: async () => assert.fail("repair must not run full ingestion") } });
  const runner = worker.createRunner(job);
  assert.equal((await runner(context)).applied, true);
  at = Date.parse(job.payload.retryDeadline) + 1;
  assert.equal((await runner(context)).duplicate, true);
  assert.equal(runtimeLoads, 1);
  assert.equal(requests, 1);
  assert.equal(resolveWorkerJobPriority(job), 90);
});

test("repair scheduling retains bounded idle priority and does not start deferred children early", async () => {
  const now = "2026-09-29T00:10:00.000Z";
  const repair = { id: "j", type, status: "queued", createdAt: now, payload: {} };
  const scheduling = createIngestWorkerSchedulingService({ lifecycle: {}, persistentJobStore: { readJobs: async () => [
    { id: "foreground", type: "ingest-materials", status: "queued" }, repair] }, now: () => now, reportError: error => { throw error; }, log() {} });
  assert.equal((await scheduling.resolveJobTypes()).includes(type), false);
  repair.createdAt = "2026-09-29T00:00:00.000Z";
  assert.equal((await scheduling.resolveJobTypes()).includes(type), true);
  const worker = createIngestWorkerService({ lifecycle: {}, persistentJobStore: {}, now: () => now });
  assert.equal(worker.createRunner({ ...repair, payload: { notBefore: "2026-09-29T00:15:00.000Z" } }), null);
});

test("missing actual research configuration fails before budget or model work", async () => {
  const snapshot = { entry: { id: "e", type: "公司", status: "已发布", summary: "old", sourceIds: ["s"] },
    finding: { id: "f", targetType: "entry", targetId: "e", category: "thin_company_intro", status: "open" }, sources: [{ id: "s", parsedText: "evidence" }] };
  const job = { id: "j", type, payload: { entryId: "e", findingId: "f", targetField: "summary", businessTaskId: "original",
    inputRevision: remediationInputRevision({ ...snapshot, targetField: "summary" }), retryDeadline: new Date(Date.now() + 60000).toISOString() } };
  const service = createWikiLintRemediationRuntime({ getResearchRuntime: () => ({}),
    store: { readRemediationResult: async () => null, readRemediationSnapshot: async () => snapshot },
    budgetRuntime: { prepareRemediation: () => assert.fail("missing config must stop before budget") } });
  const context = { executionLease: { jobId: "j", leaseId: "owner" }, checkpoint: async () => ({ ok: true }) };
  assert.equal((await service.runJob({ job, context })).code, "REMEDIATION_RESEARCH_CONFIG_REQUIRED");
});
