"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { runBudgetedRagCall } = require("../rag/rag-model-budget-call.js");
const { createModelCallBudgetService } = require("../ai/model-call-budget-service.js");
test("RAG calls retain conservative usage and exhausted original ledger across executions", async () => {
  let ledger, executions = 0;
  const context = () => ({ modelCallBudget: createModelCallBudgetService({ taskId: "original", attemptId: String(executions),
    policy: { maxCalls: 1, maxTokens: 10000, maxDurationMs: 60000 }, checkpoint: ledger,
    saveCheckpoint: async value => { ledger = structuredClone(value); return { ok: true }; } }) });
  const request = () => ({ context: context(), operation: "rag_embedding", model: "m", input: ["evidence"], run: async () => { executions++; return [[1]]; } });
  assert.deepEqual(await runBudgetedRagCall(request()), [[1]]);
  assert.equal(ledger.calls[0].status, "succeeded"); assert.equal(ledger.calls[0].actualTokens, null);
  assert(ledger.calls[0].reservedTokens > 0);
  await assert.rejects(runBudgetedRagCall(request()), { code: "MODEL_BUDGET_EXHAUSTED", modelBudgetBlocked: true });
  assert.equal(executions, 1);
});
test("RAG uncertain settlement preserves original failure and success settlement errors preserve output", async () => {
  const calls = [], context = { modelCallBudget: {
    reserve: async () => ({ ok: true, reservationId: "call" }),
    settle: async result => { calls.push(result); throw new Error("storage unavailable"); }
  } };
  const error = new Error("transport failed");
  const request = { context, operation: "rag_rerank", model: "m", input: ["evidence"] };
  await assert.rejects(runBudgetedRagCall({ ...request, run: async () => { throw error; } }), value => value === error);
  assert.deepEqual(await runBudgetedRagCall({ ...request, run: async () => [0.9] }), [0.9]);
  assert.deepEqual(calls.map(value => value.status), ["uncertain", "succeeded"]);
  assert.equal(context.modelCallWarnings.length, 2);
});
test("RAG reservation exception stops execution with a budget failure", async () => {
  await assert.rejects(runBudgetedRagCall({ context: { modelCallBudget: { reserve: async () => { throw new Error("ledger offline"); } } },
    operation: "rag_embedding", model: "m", input: ["text"], run: () => assert.fail("must not run")
  }), { code: "MODEL_BUDGET_STORAGE_UNCONFIRMED", modelBudgetBlocked: true });
});
