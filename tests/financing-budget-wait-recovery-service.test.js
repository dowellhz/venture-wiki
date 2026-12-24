"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { planBudgetWaitRecovery, createFinancingBudgetWaitRecoveryService } = require("../radar-company/financing-budget-wait-recovery-service.js");
const { isRetainedDraftRecoveryCandidate } = require("../radar-company/financing-retained-draft-recovery-service.js");
const { mergeCandidates } = require("../radar-company/auto-ingest-candidate-utils.js");
const now = Date.parse("2026-09-28T12:00:00Z");
const earlier = new Date(now - 600000).toISOString();
const candidate = {
  id: "candidate", storageKey: "candidate", companyName: "示例公司", autoIngestStatus: "failed",
  autoIngestDisposition: "budget-waiting", autoIngestJobId: "old-job", autoIngestAttempts: 1,
  autoIngestDraftId: "draft", sourceText: "retained source",
  autoIngestBudgetWait: { code: "RADAR_MODEL_BUDGET_UNAVAILABLE", jobId: "old-job", updatedAt: earlier },
  workflow: { stage: "terminal_failed", outcome: "failed" }
};

test("transient budget wait resumes through normal ingest while retaining content and identity", () => {
  const result = planBudgetWaitRecovery(candidate, {}, now);
  assert.equal(result.ok, true);
  const next = { ...candidate, ...result.patch };
  assert.equal(next.autoIngestAttempts, 1);
  assert.equal(next.autoIngestDraftId, "draft");
  assert.equal(next.sourceText, "retained source");
  assert.equal(next.workflow.nextAction, "retry_ingest");
  assert.equal(next.autoIngestJobId, "");
  assert.equal(next.autoIngestBudgetRecovery.previousJobId, "old-job");
  assert.equal(next.autoIngestBudgetRecovery.attempts, 1);
  assert.equal(isRetainedDraftRecoveryCandidate(next), false);
  assert.equal(planBudgetWaitRecovery(next, {}, now).patch, null);
  const repeated = { ...next, autoIngestStatus: "failed", autoIngestDisposition: "budget-waiting", autoIngestJobId: "old-job" };
  assert.equal(planBudgetWaitRecovery(repeated, {}, now).patch.autoIngestTaskId, next.autoIngestTaskId);
});

test("unsafe identity, terminal outcomes, rebound jobs and non-transient failures never auto-reopen", () => {
  for (const overrides of [
    { autoIngestJobId: "new-job" }, { autoIngestEntryId: "published" },
    { autoIngestSuppression: { blocked: true } },
    { workflow: { outcome: "archived" } }, { workflow: { outcome: "published" } },
    { autoIngestBudgetWait: { ...candidate.autoIngestBudgetWait, code: "RADAR_MODEL_BUDGET_IDENTITY_REQUIRED" } },
    { autoIngestBudgetWait: { ...candidate.autoIngestBudgetWait, code: "RADAR_MODEL_BUDGET_MIGRATION_REQUIRED" } }
  ]) assert.equal(planBudgetWaitRecovery({ ...candidate, ...overrides }, {}, now).patch, null);
  assert.equal(planBudgetWaitRecovery({ ...candidate, autoIngestTaskId: "invalid" }, {}, now).ok, false);
});

test("recovery count, elapsed window, backoff and content budget remain independent bounds", () => {
  for (const overrides of [
    { autoIngestBudgetRecovery: { attempts: 3, startedAt: earlier } },
    { autoIngestBudgetRecovery: { attempts: 1, startedAt: new Date(now - 7 * 86400000).toISOString() } },
    { autoIngestBudgetWait: { ...candidate.autoIngestBudgetWait, updatedAt: new Date(now).toISOString() } }
  ]) assert.equal(planBudgetWaitRecovery({ ...candidate, ...overrides }, {}, now).patch, null);
  assert.equal(planBudgetWaitRecovery({ ...candidate, autoIngestAttempts: 2 }, { autoIngestMaxAttempts: 2 }, now).ok, false);
  for (const prior of [{}, { attempts: -1, startedAt: earlier }, { attempts: 1 }, { attempts: "1", startedAt: earlier }]) {
    assert.equal(planBudgetWaitRecovery({ ...candidate, autoIngestBudgetRecovery: prior }, {}, now).ok, false);
  }
});

test("rediscovery preserves cumulative scheduling recovery history", () => {
  const next = { ...candidate, ...planBudgetWaitRecovery(candidate, {}, now).patch };
  const merged = mergeCandidates([{ id: "candidate", companyName: "示例公司" }], [next], 10);
  assert.deepEqual(merged[0].autoIngestBudgetRecovery, next.autoIngestBudgetRecovery);
});

test("runtime requires durable budget ports and requests terminal-binding transaction, never mutating stale input", async () => {
  const requests = [], audit = [];
  let accepted = false;
  const store = { isEnabled: () => true, readRadarModelBudget: async () => {}, writeRadarModelBudget: async () => {},
    commitFinancingRadarMutation: async request => { requests.push(request); return { ok: accepted }; } };
  const service = createFinancingBudgetWaitRecoveryService({ store, audit: { record: async (...args) => audit.push(args) }, nowMs: () => now });
  const state = { financingRadar: { candidates: [candidate] } };
  assert.equal(await service.recover(state), false);
  assert.equal(audit.length, 0);
  accepted = true;
  assert.equal(await service.recover(state), true);
  assert.equal(requests[0].requireTerminalBinding, true);
  assert.deepEqual(requests[0].expectedRadar.candidates, [candidate]);
  assert.equal(candidate.autoIngestStatus, "failed");
  assert.equal(audit.length, 1);
  const disabled = createFinancingBudgetWaitRecoveryService({ store: { isEnabled: () => false } });
  assert.equal(await disabled.recover(state), false);
});

test("conflicting early records do not starve later recoverable waits and each poll caps successful transitions", async () => {
  const candidates = Array.from({ length: 23 }, (_, index) => ({ ...candidate, storageKey: `candidate-${index}` }));
  const calls = [];
  const store = { isEnabled: () => true, readRadarModelBudget: async () => {}, writeRadarModelBudget: async () => {},
    commitFinancingRadarMutation: async ({ expectedRadar }) => {
      calls.push(expectedRadar.candidates[0].storageKey);
      return { ok: calls.length > 11 };
    } };
  const service = createFinancingBudgetWaitRecoveryService({ store, audit: { record: async () => {} }, nowMs: () => now });
  assert.equal(await service.recover({ financingRadar: { candidates } }), true);
  assert.equal(calls.length, 21);
});
