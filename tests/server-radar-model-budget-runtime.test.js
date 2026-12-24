"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createServerRadarModelBudgetRuntime } = require("../server/server-radar-model-budget-runtime.js");
const { executeModelRequest } = require("../ai/model-request-executor.js");

test("standalone reviews reuse the business ledger across separate candidate leases", async () => {
  let checkpoint = null;
  let revision = 0;
  let claim;
  let leases = 0;
  let releases = 0;
  const candidate = { id: "c", storageKey: "candidate-key", companyName: "测试公司", autoIngestDraftId: "d" };
  const runtime = createServerRadarModelBudgetRuntime({ isEnabled: () => true,
    readRadarDraftApprovalBinding: async () => ({ ok: true, candidate, draftRevision: "hash", draft: { qualityProfile: "financing_radar" } }),
    claimFinancingRadarCandidateWork: async () => (claim = { candidate,
      work: { candidateKey: "candidate-key", leaseId: `lease-${++leases}`, version: leases } }),
    checkpointFinancingRadarCandidateWork: async () => claim,
    releaseFinancingRadarCandidateWork: async () => { releases++; return claim; },
    bindRadarCandidateModelBudgetIdentity: async (_work, _candidate, taskId) => {
      candidate.autoIngestTaskId = taskId;
      return { ok: true, claim };
    },
    readRadarModelBudget: async identity => {
      checkpoint ||= { version: 1, taskId: identity.taskId, startedAt: Date.now(), calls: [], requestOutputTokenLimit: 64,
        limits: { maxCalls: 1, maxTokens: 1000, maxDurationMs: 60000 } };
      return { ok: true, checkpoint, revision };
    },
    writeRadarModelBudget: async (_identity, next) => {
      checkpoint = structuredClone(next); return { ok: true, revision: ++revision };
    }
  });
  const first = await runtime.runDraftApproval("d", async execution => {
    const budget = execution.executionContext.modelCallBudget;
    const reserved = await budget.reserve({ operation: "funding-review", model: "test", requestRevision: "r1", maxTokens: 100 });
    assert.equal(reserved.ok, true);
    await budget.settle({ reservationId: reserved.reservationId, status: "succeeded", actualTokens: 5 });
    return { ok: false, error: "quality" };
  });
  assert.equal(first.error, "quality");
  const second = await runtime.runDraftApproval("d", async execution => {
    assert.equal((await execution.executionContext.modelCallBudget.reserve({ operation: "funding-review", model: "test", requestRevision: "r2", maxTokens: 100 })).ok, false);
    return { ok: false, error: "budget exhausted" };
  });
  assert.equal(second.error, "budget exhausted");
  assert.equal(leases, 2);
  assert.equal(releases, 2);
  assert.equal(checkpoint.calls.length, 1);
});

test("runtime opens shared ledger and supplies an enforced output cap to real request composition", async () => {
  let checkpoint = { version: 1, taskId: "task", startedAt: Date.now(),
    limits: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 60000 }, requestOutputTokenLimit: 64, calls: [] };
  let revision = 1;
  const runtime = createServerRadarModelBudgetRuntime({ isEnabled: () => true,
    readRadarModelBudget: async () => ({ ok: true, checkpoint, revision }),
    writeRadarModelBudget: async (identity, next, options) => {
      assert.equal(identity.leaseId, "lease");
      assert.equal(options.expectedRevision, revision);
      checkpoint = structuredClone(next);
      return { ok: true, revision: ++revision };
    }
  });
  const prepared = await runtime.prepare({ channel: "融资雷达", radarTask: {
    version: 1, taskId: "task", candidateKey: "candidate", attemptId: "job"
  } }, { jobId: "job", executionLease: { jobId: "job", leaseId: "lease" } });
  assert.equal(prepared.ok, true);
  for (const maxTokens of [undefined, 1000]) {
    await executeModelRequest({ config: { model: "test", baseUrl: "https://model.test" }, prompt: "test", maxTokens,
      context: prepared.context, timeoutMs: 100, maxAttempts: 1,
      signalWithTimeout: signal => ({ signal, clear() {} }),
      fetchImpl: async (_url, options) => {
        assert.equal(JSON.parse(options.body).max_tokens, 64);
        assert.equal(checkpoint.calls.at(-1).status, "reserved");
        return { ok: true, json: async () => ({ usage: { total_tokens: 5 } }) };
      }, tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {} });
  }
  assert.equal(checkpoint.calls.length, 2);
  assert.equal(checkpoint.calls[0].attemptId, JSON.stringify(["job", "lease"]));
  assert.equal(checkpoint.calls.every(call => call.status === "succeeded"), true);
});

test("runtime prepares fact audit with the original capped ledger and exact audit identity", async () => {
  const identities = [];
  const ledger = { version: 1, taskId: "original", startedAt: Date.now(), calls: [], requestOutputTokenLimit: 64,
    limits: { maxCalls: 1, maxTokens: 1000, maxDurationMs: 60000 } };
  const runtime = createServerRadarModelBudgetRuntime({ isEnabled: () => true,
    readRadarFactAuditBudgetBinding: async () => ({ ok: true, candidate: { storageKey: "candidate", autoIngestTaskId: "original" } }),
    readRadarModelBudget: async identity => { identities.push(identity); return { ok: true, checkpoint: ledger, revision: 1 }; },
    writeRadarModelBudget: async (identity, next) => {
      identities.push(identity); assert.equal(next.taskId, "original"); return { ok: true, revision: 2 };
    } });
  const context = { executionLease: { jobId: "audit", leaseId: "owner" }, checkpoint() {} };
  const prepared = await runtime.prepareFactAudit({ id: "audit", payload: { entryId: "entry" } }, context);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.context.checkpoint, context.checkpoint);
  assert.equal(prepared.context.modelCallOutputTokenLimit, 64);
  assert.equal((await prepared.context.modelCallBudget.reserve({ operation: "wiki_lint_ai_fact_review", model: "test", requestRevision: "r", maxTokens: 100 })).ok, true);
  assert.equal(identities.length, 2);
  assert.ok(identities.every(identity => identity.kind === "fact-audit-job" && identity.taskId === "original" && identity.entryId === "entry"));
});

test("runtime prepares person enrichment with the original capped ledger", async () => {
  const identities = [];
  const ledger = { version: 1, taskId: "original", startedAt: Date.now(), calls: [], requestOutputTokenLimit: 64,
    limits: { maxCalls: 1, maxTokens: 1000, maxDurationMs: 60000 } };
  const runtime = createServerRadarModelBudgetRuntime({ isEnabled: () => true,
    readRadarPersonEnrichmentBudgetBinding: async input => {
      assert.equal(input.entryId, "company");
      return { ok: true, candidate: { storageKey: "candidate", autoIngestTaskId: "original" } };
    },
    readRadarModelBudget: async identity => { identities.push(identity); return { ok: true, checkpoint: ledger, revision: 1 }; },
    writeRadarModelBudget: async identity => { identities.push(identity); return { ok: true, revision: 2 }; } });
  const context = { executionLease: { jobId: "person-job", leaseId: "owner" }, checkpoint() {} };
  const prepared = await runtime.preparePersonEnrichment({ id: "person-job", payload: { entryId: "company" } }, context);
  assert.equal(prepared.ok, true);
  assert.equal(prepared.context.radarBusinessTaskId, "original");
  assert.equal((await prepared.context.modelCallBudget.reserve({ operation: "person_fact_clean", model: "test",
    requestRevision: "r", maxTokens: 100 })).ok, true);
  assert.ok(identities.every(identity => identity.kind === "person-enrichment-job" && identity.entryId === "company"));
});

test("remediation retry jobs share the original cap and cannot receive a new budget", async () => {
  let ledger = { version: 1, taskId: "original", startedAt: Date.now(), calls: [], requestOutputTokenLimit: 64,
    limits: { maxCalls: 1, maxTokens: 1000, maxDurationMs: 60000 } };
  let revision = 1;
  const identities = [];
  const runtime = createServerRadarModelBudgetRuntime({ isEnabled: () => true,
    readRadarRemediationBudgetBinding: async () => ({ ok: true, candidate: { storageKey: "candidate", autoIngestTaskId: "original" } }),
    readRadarModelBudget: async identity => { identities.push(identity); return { ok: true, checkpoint: structuredClone(ledger), revision }; },
    writeRadarModelBudget: async (identity, next, options) => {
      identities.push(identity);
      assert.equal(options.expectedRevision, revision);
      ledger = structuredClone(next);
      return { ok: true, revision: ++revision };
    } });
  const prepare = jobId => runtime.prepareRemediation({ id: jobId, payload: { entryId: "entry", taskId: "forged" } },
    { executionLease: { jobId, leaseId: `lease-${jobId}` }, checkpoint: async () => ({ ok: true }) });
  const first = await prepare("repair-first");
  assert.equal(first.ok, true);
  assert.equal(first.context.modelCallOutputTokenLimit, 64);
  const request = { operation: "wiki_lint_patch", model: "test", requestRevision: "r", maxTokens: 100 };
  const reserved = await first.context.modelCallBudget.reserve(request);
  assert.equal(reserved.ok, true);
  assert.equal((await first.context.modelCallBudget.settle({ reservationId: reserved.reservationId, status: "succeeded", actualTokens: 5 })).ok, true);
  const retry = await prepare("repair-retry");
  assert.equal(retry.ok, true);
  assert.equal((await retry.context.modelCallBudget.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(ledger.calls.length, 1);
  assert.ok(identities.every(identity => identity.kind === "remediation-job" && identity.taskId === "original" && identity.entryId === "entry"));
});
