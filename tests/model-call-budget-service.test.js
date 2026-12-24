"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createModelCallBudgetService, executeModelRequest } = require("../ai/model-execution-public.js");

function fixture(overrides = {}) {
  let stored;
  let sequence = 0;
  const options = { taskId: "candidate:stable", attemptId: "job:one",
    policy: { maxCalls: 2, maxTokens: 10000, maxDurationMs: 1000 }, now: () => 100,
    createId: () => `call:${++sequence}`,
    saveCheckpoint: async value => { stored = value; return { ok: true }; }, ...overrides };
  return { service: createModelCallBudgetService(options), options, stored: () => stored };
}
const request = { operation: "analysis", model: "test", requestRevision: "hash", maxTokens: 100 };

test("concurrent reservations cannot exceed call or token limits", async () => {
  const { service } = fixture({ policy: { maxCalls: 3, maxTokens: 150, maxDurationMs: 1000 } });
  const results = await Promise.all([service.reserve(request), service.reserve(request)]);
  assert.equal(results[0].ok, true);
  assert.equal(results[1].code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal(service.snapshot().calls.length, 1);
});

test("restart preserves uncertain consumption and does not revive the old attempt", async () => {
  const { service, options, stored } = fixture({ policy: { maxCalls: 1, maxTokens: 100, maxDurationMs: 1000 } });
  const reserved = await service.reserve(request);
  const resumed = createModelCallBudgetService({ ...options, attemptId: "job:two", checkpoint: stored() });
  assert.equal((await resumed.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  assert.equal((await resumed.settle({ reservationId: reserved.reservationId, status: "succeeded", actualTokens: 1 })).code,
    "MODEL_BUDGET_OWNER_CONFLICT");
  assert.equal(resumed.snapshot().calls[0].status, "reserved");
});

test("duplicate settlement is idempotent and successful consumption cannot regress", async () => {
  const { service } = fixture();
  const { reservationId } = await service.reserve(request);
  await service.settle({ reservationId, status: "uncertain" });
  await service.settle({ reservationId, status: "succeeded", actualTokens: 50 });
  assert.equal((await service.settle({ reservationId, status: "succeeded", actualTokens: 50 })).duplicate, true);
  assert.equal((await service.settle({ reservationId, status: "uncertain" })).code, "MODEL_BUDGET_TERMINAL_CONFLICT");
  assert.equal(service.snapshot().calls[0].actualTokens, 50);
});

test("incompatible identity, policy, or corrupt history requires migration", async () => {
  const { service, options, stored } = fixture();
  await service.reserve(request);
  for (const checkpoint of [{ ...stored(), taskId: "another" }, { ...stored(), version: 0 },
    { ...stored(), calls: [{ ...stored().calls[0], reservedTokens: -1 }] }]) {
    assert.throws(() => createModelCallBudgetService({ ...options, checkpoint }), TypeError);
  }
  assert.throws(() => createModelCallBudgetService({ ...options, checkpoint: stored(),
    policy: { ...options.policy, maxCalls: 3 } }), /migration/);
});

test("expired task time and actual token overrun prevent new calls", async () => {
  let clock = 100;
  const { service } = fixture({ now: () => clock });
  const { reservationId } = await service.reserve(request);
  await service.settle({ reservationId, status: "succeeded", actualTokens: 20000 });
  assert.equal((await service.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
  const timed = fixture({ now: () => clock }).service;
  clock = 1100;
  assert.equal((await timed.reserve(request)).code, "MODEL_BUDGET_EXHAUSTED");
});

test("unconfirmed reservation cannot dispatch and cannot be overwritten without reload", async () => {
  for (const saved of [undefined, { ok: false }, { conflict: true }]) {
    let writes = 0;
    const { service } = fixture({ saveCheckpoint: async () => { writes += 1; return saved; } });
    assert.equal((await service.reserve(request)).ok, false);
    assert.equal((await service.reserve(request)).ok, false);
    assert.equal(writes, 1);
    assert.equal(service.snapshot().calls.length, 0);
  }
});

function modelOptions(budget, fetchImpl) {
  return { config: { model: "test", baseUrl: "https://model.test" }, prompt: "test", maxTokens: 100,
    timeoutMs: 500, maxAttempts: 3, retryDelayMs: 0, context: { modelCallBudget: budget },
    signalWithTimeout: signal => ({ signal, clear() {} }), fetchImpl,
    tracePrompt: async () => {}, traceResponse: async () => {}, recordUsage: async () => {} };
}

test("transport retries reserve independently and stop before a third network call", async () => {
  const { service, stored } = fixture();
  let calls = 0;
  await assert.rejects(executeModelRequest(modelOptions(service, async () => {
    calls += 1;
    assert.equal(stored().calls.length, calls);
    return { ok: false, status: 503 };
  })), { code: "MODEL_BUDGET_EXHAUSTED" });
  assert.equal(calls, 2);
  assert.equal(stored().calls.every(call => call.status === "uncertain"), true);
});

test("reservation storage failure prevents network dispatch", async () => {
  const { service } = fixture({ saveCheckpoint: async () => { throw new Error("write uncertain"); } });
  let calls = 0;
  await assert.rejects(executeModelRequest(modelOptions(service, async () => { calls += 1; })),
    { code: "MODEL_BUDGET_STORAGE_UNCERTAIN" });
  assert.equal(calls, 0);
});

test("successful response remains available when usage settlement is uncertain", async () => {
  let writes = 0;
  const { service } = fixture({ saveCheckpoint: async () => {
    if (++writes > 1) throw new Error("response lost");
    return { ok: true };
  } });
  const result = await executeModelRequest(modelOptions(service, async () => ({ ok: true,
    json: async () => ({ choices: [{ message: { content: "retained model output" } }], usage: { total_tokens: 5 } }) })));
  assert.equal(result.payload.choices[0].message.content, "retained model output");
  assert.equal(result.budgetSettlement.code, "MODEL_BUDGET_STORAGE_UNCERTAIN");
  assert.equal((await service.reserve(request)).ok, false);
});

test("operation reservations survive restart, omitted limits and increased configuration", async () => {
  const f = fixture({ policy: { maxCalls: 10, maxTokens: 10000, maxDurationMs: 1000 } });
  const stageRequest = { ...request, operationBudget: { maxCalls: 2, priorCalls: 1 } };
  assert.equal((await f.service.reserve(stageRequest)).ok, true);
  assert.deepEqual(f.stored().operationBudgets.analysis, { maxCalls: 2, historicalCalls: 1 });
  const restarted = createModelCallBudgetService({ ...f.options, attemptId: "job:replacement", checkpoint: f.stored() });
  assert.equal((await restarted.reserve(request)).code, "MODEL_OPERATION_BUDGET_EXHAUSTED");
  assert.equal((await restarted.reserve({ ...request, operationBudget: { maxCalls: 9, priorCalls: 0 } })).code,
    "MODEL_OPERATION_BUDGET_EXHAUSTED");
  assert.equal((await restarted.reserve({ ...request, operation: "audit" })).ok, true);
});

test("operation quotas include older ledger calls and serialize concurrent reservations", async () => {
  const f = fixture({ policy: { maxCalls: 10, maxTokens: 10000, maxDurationMs: 1000 } });
  await f.service.reserve(request);
  const stageRequest = { ...request, operationBudget: { maxCalls: 3, priorCalls: 1 } };
  const results = await Promise.all([f.service.reserve(stageRequest), f.service.reserve(stageRequest)]);
  assert.equal(results[0].ok, true);
  assert.equal(results[1].code, "MODEL_OPERATION_BUDGET_EXHAUSTED");
  assert.equal(f.stored().operationBudgets.analysis.historicalCalls, 1);
});

test("invalid operation history fails closed and stage exhaustion does not mutate the ledger", async () => {
  const f = fixture();
  const before = f.service.snapshot();
  for (const operationBudget of [null, {}, { maxCalls: 3, priorCalls: -1 }, { maxCalls: 3, priorCalls: "1" }]) {
    assert.equal((await f.service.reserve({ ...request, operationBudget })).code, "MODEL_BUDGET_INVALID_REQUEST");
  }
  assert.equal((await f.service.reserve({ ...request, operationBudget: { maxCalls: 3, priorCalls: 3 } })).code,
    "MODEL_OPERATION_BUDGET_EXHAUSTED");
  assert.deepEqual(f.service.snapshot(), before);
  for (const operationBudgets of [null, [], { analysis: { maxCalls: 0, historicalCalls: 0 } },
    { analysis: { maxCalls: 3, historicalCalls: -1 } }]) {
    assert.throws(() => createModelCallBudgetService({ ...f.options, checkpoint: { ...before, operationBudgets } }), /migration/);
  }
});

test("executor applies operation quota to every transport attempt before network dispatch", async () => {
  const f = fixture({ policy: { maxCalls: 10, maxTokens: 10000, maxDurationMs: 1000 } });
  let calls = 0;
  const options = modelOptions(f.service, async () => {
    calls += 1;
    assert.equal(f.stored().operationBudgets.model_request.maxCalls, 1);
    return { ok: false, status: 503 };
  });
  options.context.modelCallOperationBudgets = { model_request: { maxCalls: 1, priorCalls: 0 } };
  await assert.rejects(executeModelRequest(options), { code: "MODEL_OPERATION_BUDGET_EXHAUSTED" });
  assert.equal(calls, 1);
  assert.equal(f.stored().calls[0].status, "uncertain");
});
