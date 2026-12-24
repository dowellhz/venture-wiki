"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { modelServiceFailure, serviceWait, MAX_PROBES } = require("../shared/radar-service-recovery.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
const { retireModelBudgetCheckpoint } = require("../ai/model-budget-retirement.js");
const { createFinancingModelBudgetSessionService } = require("../radar-company/financing-model-budget-session-service.js");
const { createFinancingCandidateSemanticNormalizationService } = require("../radar-company/financing-candidate-semantic-normalization-service.js");
const { createFinancingCandidateSemanticNormalizationAiService } = require("../radar-company/financing-candidate-semantic-normalization-ai-service.js");
const { createFinancingCandidateSemanticBacklogService, isSemanticWorkDue } = require("../radar-company/financing-candidate-semantic-backlog-service.js");
const { createFinancingRadarCandidateWorkCoordinator } = require("../radar-company/financing-radar-candidate-work-coordinator.js");
const { semanticOperation } = require("../radar-company/semantic-service-recovery.js");

const now = Date.parse("2026-12-24T08:00:00Z");
const legacy = {
  id: "a", companyName: "测试公司", sourceText: "原材料", workflow: { stage: "semantic_pending", outcome: "blocked" },
  workflowWork: { purpose: "normalize_semantics", leaseId: "lease" },
  semanticNormalization: { status: "pending", policyVersion: "3", attempts: 3, reason: "ai-call-failed" }
};

test("service classification separates model transport failures from invalid facts and bounded retries survive restarts", () => {
  assert.equal(modelServiceFailure({ status: 402 }), "HTTP_402");
  assert.equal(modelServiceFailure(new Error("融资候选语义核验 HTTP 429")), "HTTP_429");
  assert.equal(modelServiceFailure(new Error("未返回合法 JSON")), "");
  assert.equal(modelServiceFailure({ code: "MODEL_OPERATION_BUDGET_EXHAUSTED" }), "");
  let wait;
  let clock = new Date(now).toISOString();
  for (let i = 1; i <= MAX_PROBES; i++) {
    wait = serviceWait(structuredClone(wait), "HTTP_402", clock);
    assert.equal(wait.attempts, i);
    assert.equal(wait.exhausted, i === MAX_PROBES);
    clock = wait.nextRetryAt;
  }
  assert.equal(clock, "");
});

test("semantic model errors wait without consuming evidence attempts and resume in small batches", async () => {
  let clock = now;
  let calls = 0;
  const provider = createFinancingCandidateSemanticNormalizationAiService({
    structuredModelService: { generateJson: async ({ operation }, context) => {
      calls++;
      assert.ok(context.modelCallOperationBudgets[operation]);
      if (clock === now) throw new Error("核验 HTTP 402");
      assert.equal(operation, semanticOperation(legacy.semanticNormalization));
      return { ok: true, value: { confidence: 0.95, financingSubjectConfirmed: false } };
    } }
  });
  const { normalizeCandidate } = createFinancingCandidateSemanticNormalizationService({
    callSemanticModel: async (candidate, _config, context) => (await provider.normalizeCandidate(candidate, context)).value
  });
  const pass = state => createFinancingCandidateSemanticBacklogService({
    workCoordinator: createFinancingRadarCandidateWorkCoordinator(), writeRadarState: async () => {},
    normalizeCandidate, now: () => new Date(clock)
  }).processPendingCandidates(state, { aiSemanticNormalizationBacklogMaxPerRun: 1 });
  const first = { ...legacy, semanticNormalization: { status: "pending", attempts: 1 } };
  let state = await pass({ financingRadar: { candidates: [first, legacy] } });
  const waited = state.financingRadar.candidates[0];
  assert.equal(calls, 1);
  assert.equal(waited.semanticNormalization.attempts, 1);
  assert.equal(waited.semanticNormalization.serviceWait.code, "HTTP_402");
  assert.equal(isSemanticWorkDue(waited, {}, new Date(clock)), false);
  assert.equal(isSemanticWorkDue(legacy, {}, new Date(clock)), true);
  clock += 1800000;
  state = await pass(structuredClone(state));
  assert.equal(calls, 2);
  assert.equal(state.financingRadar.candidates[0].semanticNormalization.status, "rejected");
  assert.equal(state.financingRadar.candidates[0].sourceText, "原材料");
  assert.equal(isSemanticWorkDue({ ...legacy, autoIngestEntryId: "entry" }), false);
  assert.equal(isSemanticWorkDue({ ...legacy, workflow: { outcome: "published" } }), false);
  assert.equal(isSemanticWorkDue({ ...legacy, semanticNormalization: { ...legacy.semanticNormalization, reason: "low-confidence" } }), false);
});

test("only leased semantic recovery can start one fixed extension on an expired ledger without restoring tokens", async () => {
  let clock = now;
  let ledger = { version: 1, taskId: "task", startedAt: now - 1000000, requestOutputTokenLimit: 100,
    limits: { maxCalls: 3, maxTokens: 220, maxDurationMs: 100000 },
    calls: [{ id: "original", startedAt: now - 999999, operation: "other", requestRevision: "old",
      attemptId: "first", model: "test", status: "uncertain", reservedTokens: 100 }] };
  const service = createFinancingModelBudgetSessionService({
    store: {
      readRadarModelBudget: async () => ({ ok: true, revision: 1, candidate: legacy, checkpoint: structuredClone(ledger) }),
      writeRadarModelBudget: async (_identity, next) => { ledger = next; return { ok: true, revision: 2 }; }
    },
    createBudgetService: options => createModelCallBudgetService({ ...options, now: () => clock })
  });
  const open = async (leaseId = "lease") => (await service.open({
    identity: { taskId: "task", kind: "candidate-work", candidateKey: "a", leaseId, version: 2 }
  })).budget;
  const request = { model: "test", operation: semanticOperation(legacy.semanticNormalization),
    requestRevision: "v1", maxTokens: 100 };
  assert.equal((await (await open("other")).reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal((await (await open()).reserve({ ...request, operation: "other" })).ok, false);
  assert.equal((await (await open()).reserve(request)).ok, true);
  assert.equal(ledger.calls.length, 2);
  assert.equal(ledger.startedAt, now - 1000000);
  assert.equal(ledger.serviceRecovery.expiresAt, now + 100000);
  assert.equal((await (await open()).reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(retireModelBudgetCheckpoint(ledger, { nowMs: now + 5000, fingerprint: "fp", allowIncomplete: true }).retired, false);
  clock += 100001;
  assert.equal((await (await open()).reserve({ ...request, maxTokens: 1 })).code, "MODEL_BUDGET_EXHAUSTED");
});
