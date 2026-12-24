"use strict";
const { createHash } = require("node:crypto");
const { runCheckpointedRagModelCall } = require("./rag-model-result-checkpoint.js");
const { observeModelCall } = require("../shared/model-call-observation.js");

async function runBudgetedRagCall({ context = {}, operation, model, input, run, validate }) {
  context.signal?.throwIfAborted?.();
  return runCheckpointedRagModelCall({ context, operation, model, input, validate,
    run: callContext => executeBudgetedCall({ context: callContext, operation, model, input, run }) });
}

async function executeBudgetedCall({ context, operation, model, input, run }) {
  context.signal?.throwIfAborted?.();
  const budget = context.modelCallBudget;
  if (!budget) return run();
  const serialized = JSON.stringify({ operation, model, input });
  const operationBudget = context.modelCallOperationBudgets?.[operation];
  let reserved;
  try { reserved = await budget.reserve({ operation, model,
    requestRevision: createHash("sha256").update(serialized).digest("hex"),
    maxTokens: Math.max(1, Buffer.byteLength(serialized, "utf8")),
    ...(operationBudget ? { operationBudget } : {}) }); }
  catch (error) { throw budgetError({ code: error.code, error: error.message }); }
  if (!reserved?.ok) throw budgetError(reserved);
  async function settle(status) {
    await observeModelCall(context, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED", async () => {
      const result = await budget.settle({ reservationId: reserved.reservationId, status, actualTokens: null });
      if (!result?.ok) throw budgetError(result);
    });
  }
  let value;
  try { context.signal?.throwIfAborted?.(); value = await run(); }
  catch (error) { await settle("uncertain"); throw error; }
  // Embedding/reranker adapters do not expose reliable usage: retain the reservation.
  await settle("succeeded");
  return value;
}
function budgetError(result) {
  return Object.assign(new Error(result?.error || "RAG budget reservation unconfirmed"), {
    code: result?.code || "MODEL_BUDGET_STORAGE_UNCONFIRMED", retryable: false, modelBudgetBlocked: true
  });
}
module.exports = { runBudgetedRagCall };
