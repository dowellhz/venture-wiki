"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createWikiLintFactAuditRuntime } = require("../scripts/wiki-lint-fact-audit-runtime.js");
const { createServerRadarModelBudgetRuntime } = require("../server/server-radar-model-budget-runtime.js");
const { createWikiLintAiReviewService } = require("../quality/wiki-lint-ai-review-service.js");
const { createIngestWorkerService } = require("../ingest/ingest-worker-service.js");
const { createIngestWorkerSchedulingService } = require("../ingest/ingest-worker-scheduling-service.js");
const { resolveWorkerJobPriority } = require("../ingest/ingest-worker-job-runtime.js");

const type = "wiki-lint-fact-audit";
test("worker dispatches a fact audit through original budget and checkpoint to fenced persistence", async () => {
  const job = { id: "audit", type, payload: { entryId: "e", retryDeadline: new Date(Date.now() + 60000).toISOString() } };
  const snapshot = { entry: { id: "e", type: "公司", status: "已发布", sourceIds: ["s"], summary: "CEO A" }, sources: [{ id: "s", parsedText: "CEO A" }] };
  let checkpoint = {};
  let ledger = { version: 1, taskId: "original", startedAt: Date.now(), calls: [], requestOutputTokenLimit: 128,
    limits: { maxCalls: 1, maxTokens: 10000, maxDurationMs: 60000 } };
  let revision = 1;
  let requests = 0;
  let saves = 0;
  const store = { isEnabled: () => true,
    readFactAuditResult: async () => null,
    readFactAuditSnapshot: async () => structuredClone(snapshot),
    readRadarFactAuditBudgetBinding: async () => ({ ok: true, candidate: { storageKey: "c", autoIngestTaskId: "original" } }),
    readRadarModelBudget: async identity => { assert.equal(identity.kind, "fact-audit-job"); return { ok: true, checkpoint: ledger, revision }; },
    writeRadarModelBudget: async (_identity, next, options) => {
      assert.equal(options.expectedRevision, revision); ledger = structuredClone(next); return { ok: true, revision: ++revision };
    },
    persistFactAuditReview: async payload => {
      assert.deepEqual(payload.expectedSnapshot, snapshot);
      assert.equal(payload.executionLease.leaseId, "owner");
      return ++saves === 1 ? { ok: false, code: "FACT_AUDIT_INPUT_CONFLICT" } : { ok: true };
    } };
  const aiReviewService = createWikiLintAiReviewService({ getModelConfig: () => ({ apiKey: "key", model: "test" }),
    fetchImpl: async () => { requests++; return { ok: true, json: async () => ({ choices: [{ message: {
      content: JSON.stringify({ reviews: [{ entryId: "e", hasConflict: false, conflicts: [] }] })
    } }], usage: { total_tokens: 10 } }) }; } });
  const service = createWikiLintFactAuditRuntime({ store, budgetRuntime: createServerRadarModelBudgetRuntime(store), aiReviewService });
  const worker = createIngestWorkerService({ lifecycle: {}, persistentJobStore: {}, wikiLintFactAuditJobService: service,
    ingestService: { ingestMaterials: async () => assert.fail("must not run ordinary ingestion") } });
  const context = () => ({ executionLease: { jobId: "audit", leaseId: "owner" }, checkpointData: structuredClone(checkpoint),
    checkpoint: async patch => { checkpoint = structuredClone({ ...checkpoint, ...patch }); return { ok: true }; } });
  const runner = worker.createRunner(job);
  assert.equal(typeof runner, "function");
  assert.equal((await runner(context())).code, "FACT_AUDIT_INPUT_CONFLICT");
  assert.equal((await runner(context())).ok, true);
  assert.equal(requests, 1);
  assert.equal(ledger.calls.length, 1);
  assert.equal(ledger.calls[0].status, "succeeded");
  assert.equal(resolveWorkerJobPriority(job), 90);
});

test("fact audits wait behind foreground work but become eligible after the bounded queue wait", async () => {
  const now = "2026-09-29T00:10:00.000Z";
  const audit = { id: "a", type, status: "queued", createdAt: now, payload: { entryId: "e" } };
  const jobs = [{ id: "foreground", type: "ingest-materials", status: "queued" }, audit];
  const scheduling = createIngestWorkerSchedulingService({ lifecycle: {}, persistentJobStore: { readJobs: async () => jobs },
    now: () => now, reportError: error => { throw error; }, log() {} });
  assert.equal((await scheduling.resolveJobTypes()).includes(type), false);
  audit.createdAt = "2026-09-29T00:00:00.000Z";
  assert.equal((await scheduling.resolveJobTypes()).includes(type), true);
});

test("fact audit retry delay prevents the worker from starting a queued child too early", () => {
  const worker = createIngestWorkerService({ lifecycle: {}, persistentJobStore: {}, now: () => "2026-09-29T00:00:00.000Z" });
  assert.equal(worker.createRunner({ id: "retry", type, payload: { entryId: "e", notBefore: "2026-09-29T00:05:00.000Z" } }), null);
});
