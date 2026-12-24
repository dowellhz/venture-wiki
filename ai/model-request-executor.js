"use strict";

const { observeModelCall, recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { createHash } = require("node:crypto");
const { recordTokenUsage } = require("../shared/token-usage-service.js");
const { callModelWithRetry } = require("./model-json-call-service.js");
const { normalizeModelMessages, resolveModelRequestUrl } = require("./model-request-utils.js");
const { traceModelPrompt, traceModelResponse } = require("./model-prompt-trace-service.js");
const { withRetry } = require("../shared/retry.js");

const LATE_RESULT_RETENTION_RETRY_POLICY = Object.freeze({
  maxAttempts: 2,
  baseDelayMs: 200,
  maxDelayMs: 200,
  backoff: "fixed"
});

async function executeModelRequest({
  config = {},
  apiKey = "",
  label = "模型请求",
  operation = "model_request",
  messages,
  prompt,
  temperature,
  maxTokens,
  responseFormat,
  extraBody = {},
  requestHeaders = {},
  timeoutMs,
  maxAttempts,
  retryDelayMs,
  context = {},
  auditMeta = {},
  signalWithTimeout = createSignalWithTimeout,
  appendAuditEvent = async () => {},
  fetchImpl = (...args) => fetch(...args),
  readRuntimeEnv = () => "",
  modelRequestUrl = resolveModelRequestUrl,
  recordUsage = recordTokenUsage,
  tracePrompt = traceModelPrompt,
  traceResponse = traceModelResponse,
  usage = {},
  parseResponse,
  beforeSuccessSettlement,
  retainLateResult,
  lateResultRetentionRetryPolicy = LATE_RESULT_RETENTION_RETRY_POLICY,
  preserveResultOnConfirmationFailure = false,
  httpErrorLabel = label
} = {}) {
  context = { ...context, modelCallWarnings: [] };
  const normalizedMessages = normalizeModelMessages(messages, prompt);
  const body = buildRequestBody({
    config,
    messages: normalizedMessages,
    temperature,
    maxTokens,
    responseFormat,
    extraBody
  });
  if (context.modelCallBudget && Number.isSafeInteger(context.modelCallOutputTokenLimit) && context.modelCallOutputTokenLimit > 0) {
    body.max_tokens = Number.isSafeInteger(body.max_tokens) && body.max_tokens > 0
      ? Math.min(body.max_tokens, context.modelCallOutputTokenLimit) : context.modelCallOutputTokenLimit;
  }
  const result = await callModelWithRetry({
    label,
    operation,
    timeoutMs,
    context,
    signalWithTimeout,
    appendAuditEvent,
    auditMeta,
    maxAttempts,
    retryDelayMs,
    readRuntimeEnv,
    run: async (signal) => {
      await observeModelCall(context, "MODEL_PROMPT_TRACE_FAILED", () => tracePrompt(appendAuditEvent, {
        operation,
        label,
        meta: auditMeta,
        messages: normalizedMessages
      }));
      const requestUrl = modelRequestUrl(config);
      const requestBody = JSON.stringify(body);
      const requestRevision = createHash("sha256").update(JSON.stringify([requestUrl, operation, body])).digest("hex");
      const budget = context.modelCallBudget;
      let reservationId;
      if (budget) {
        if (!Number.isSafeInteger(body.max_tokens) || body.max_tokens <= 0) {
          throw budgetError({ code: "MODEL_BUDGET_INVALID_REQUEST", error: "Budgeted requests require an explicit output token limit" });
        }
        const operationBudgets = context.modelCallOperationBudgets || {};
        const reserved = await budget.reserve({ operation, model: config.model,
          ...(Object.hasOwn(operationBudgets, operation) ? { operationBudget: operationBudgets[operation] } : {}),
          requestRevision,
          maxTokens: Buffer.byteLength(requestBody, "utf8") + body.max_tokens });
        if (!reserved?.ok) throw budgetError(reserved);
        reservationId = reserved.reservationId;
      }
      let payload;
      try {
        signal?.throwIfAborted?.();
        const response = await fetchImpl(requestUrl, {
          method: "POST",
          signal,
          headers: {
            "Content-Type": "application/json",
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
            ...requestHeaders
          },
          body: requestBody
        });
        if (!response.ok) throw createModelHttpError(httpErrorLabel, response.status);
        payload = await response.json();
      } catch (error) {
        if (budget) await observeModelCall(context, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED",
          () => budget.settle({ reservationId, status: "uncertain" }));
        throw error;
      }
      let value;
      try {
        value = typeof parseResponse === "function" ? await parseResponse(payload) : payload;
      } catch (error) {
        if (budget) await observeModelCall(context, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED",
          () => budget.settle({ reservationId, status: "uncertain" }));
        throw error;
      }
      if (context.signal?.aborted || signal?.aborted) {
        const retained = await observeModelCall(context, "MODEL_LATE_RESULT_RETENTION_UNCONFIRMED", () =>
          retainLateModelResult(context, { payload, value, reservationId, requestRevision, operation, config }, {
            retainLateResult,
            retryPolicy: lateResultRetentionRetryPolicy
          }));
        const durableSettlement = retained?.ok && retained.value?.budgetSettlement?.status === "uncertain"
          ? retained.value.budgetSettlement : null;
        const settlement = durableSettlement ? { ok: true, value: durableSettlement }
          : budget ? await observeModelCall(context, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED",
            () => budget.settle({ reservationId, status: "uncertain" })) : null;
        throw lateAbortError(context.signal?.aborted ? context.signal : signal, retained, settlement);
      }
      if (typeof beforeSuccessSettlement === "function") {
        try {
          await beforeSuccessSettlement({ payload, value, reservationId });
        } catch (error) {
          recordModelCallWarnings(context, [{
            ok: false,
            code: error.code || "MODEL_RESULT_CHECKPOINT_UNCONFIRMED",
            error: error.message || String(error),
            retryable: error.retryable !== false
          }]);
          const retained = typeof retainLateResult === "function" || context.lateModelArtifactStore
            ? await observeModelCall(context, "MODEL_LATE_RESULT_RETENTION_UNCONFIRMED", () =>
              retainLateModelResult(context, { payload, value, reservationId, requestRevision, operation, config }, {
                retainLateResult,
                retryPolicy: lateResultRetentionRetryPolicy
              })) : null;
          const durableSettlement = retained?.ok && retained.value?.budgetSettlement?.status === "uncertain"
            ? retained.value.budgetSettlement : null;
          const settlement = durableSettlement ? { ok: true, value: durableSettlement }
            : budget ? await observeModelCall(context, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED",
              () => budget.settle({ reservationId, status: "uncertain" })) : null;
          const budgetSettlement = settlement?.ok ? settlement.value : settlement;
          if (!preserveResultOnConfirmationFailure) {
            error.retryable = false;
            throw error;
          }
          // The paid response remains visible, but an unconfirmed reusable artifact must never
          // be recorded as a successful budget settlement or trigger an immediate paid retry.
          return {
            payload,
            ...(retained ? { lateResultRetention: retained?.ok ? retained.value : retained } : {}),
            ...(budgetSettlement ? { budgetSettlement } : {}),
            value
          };
        }
      }
      // Confirm the reusable result before settling successful usage so a crash cannot retain
      // a paid success without its artifact.
      const settlement = budget ? await observeModelCall(context, "MODEL_BUDGET_SETTLEMENT_UNCONFIRMED",
        () => budget.settle({ reservationId, status: "succeeded",
        actualTokens: Number.isSafeInteger(payload.usage?.total_tokens) && payload.usage.total_tokens >= 0
          ? payload.usage.total_tokens : null })) : null;
      const budgetSettlement = settlement?.ok ? settlement.value : settlement;
      return {
        payload,
        ...(budgetSettlement ? { budgetSettlement } : {}),
        value
      };
    }
  });
  await observeModelCall(context, "MODEL_RESPONSE_TRACE_FAILED", () => traceResponse(appendAuditEvent, {
    operation, label, meta: auditMeta, payload: result.payload
  }));
  await observeModelCall(context, "MODEL_USAGE_RECORD_FAILED", () => recordUsage(appendAuditEvent, {
    provider: config.provider || config.providerId || "deepseek",
    model: config.model || "",
    operation,
    usage: result.payload.usage,
    ...usage
  }));
  return { ...result, ...(context.modelCallWarnings.length ? { modelCallWarnings: context.modelCallWarnings } : {}) };
}

async function retainLateModelResult(context, detail, { retainLateResult, retryPolicy } = {}) {
  const policy = normalizeLateResultRetentionRetryPolicy(retryPolicy);
  const retain = typeof retainLateResult === "function"
    ? retainLateResult
    : input => retainDefaultLateResult(context, input);
  return withRetry(async () => {
    const saved = await retain(detail);
    if (saved?.ok === false) throw retentionError(saved);
    return saved;
  }, {
    ...policy,
    shouldRetry: error => error?.retryable === true,
    onRetry: ({ attempt, nextAttempt, delayMs, error }) => recordModelCallWarnings(context, [{
      ok: false,
      code: "MODEL_LATE_RESULT_RETENTION_RETRY",
      error: error?.message || String(error),
      retryable: true,
      attempt,
      nextAttempt,
      delayMs
    }])
  })();
}

function normalizeLateResultRetentionRetryPolicy(policy = {}) {
  const maxAttempts = Number(policy.maxAttempts);
  const baseDelayMs = Number(policy.baseDelayMs);
  const maxDelayMs = Number(policy.maxDelayMs);
  return {
    maxAttempts: Number.isSafeInteger(maxAttempts) && maxAttempts >= 1 && maxAttempts <= 3
      ? maxAttempts : LATE_RESULT_RETENTION_RETRY_POLICY.maxAttempts,
    baseDelayMs: Number.isSafeInteger(baseDelayMs) && baseDelayMs >= 0 && baseDelayMs <= 1000
      ? baseDelayMs : LATE_RESULT_RETENTION_RETRY_POLICY.baseDelayMs,
    maxDelayMs: Number.isSafeInteger(maxDelayMs) && maxDelayMs >= 0 && maxDelayMs <= 1000
      ? maxDelayMs : LATE_RESULT_RETENTION_RETRY_POLICY.maxDelayMs,
    backoff: ["fixed", "linear", "exponential"].includes(policy.backoff)
      ? policy.backoff : LATE_RESULT_RETENTION_RETRY_POLICY.backoff
  };
}

async function retainDefaultLateResult(context, detail) {
  if (typeof context.lateModelArtifactStore?.write !== "function") throw new Error("Late model artifact store unavailable");
  const saved = await context.lateModelArtifactStore.write({
    value: detail.value,
    model: String(detail.config.model || ""),
    usage: detail.payload?.usage || {}
  }, {
    requestKey: detail.requestRevision,
    artifactKind: "model-response",
    inputRevision: detail.requestRevision,
    budgetRequestRevision: detail.requestRevision,
    reservationId: String(detail.reservationId || ""),
    metadata: { operation: detail.operation, provider: detail.config.provider || detail.config.providerId || "" }
  });
  if (saved?.ok !== true) throw Object.assign(new Error(saved?.error || "Late model artifact retention unconfirmed"), {
    code: saved?.code || "MODEL_LATE_RESULT_RETENTION_UNCONFIRMED",
    retryable: saved?.retryable === true
  });
  return saved;
}

function retentionError(result) {
  return Object.assign(new Error(result?.error || "Late model artifact retention unconfirmed"), {
    code: result?.code || "MODEL_LATE_RESULT_RETENTION_UNCONFIRMED",
    retryable: result?.retryable === true
  });
}

function lateAbortError(signal, retained, settlement) {
  const reason = signal?.reason;
  const error = new Error(reason instanceof Error && reason.message
    ? reason.message : "Model result arrived after execution cancellation", { cause: reason });
  error.name = "AbortError";
  error.lateResultRetention = retained?.ok ? retained.value : retained;
  if (settlement) error.budgetSettlement = settlement?.ok ? settlement.value : settlement;
  return error;
}

function budgetError(result) {
  return Object.assign(new Error(result?.error || "Model call budget reservation failed"), {
    code: result?.code || "MODEL_BUDGET_STORAGE_UNCONFIRMED", retryable: false
  });
}

function buildRequestBody({ config, messages, temperature, maxTokens, responseFormat, extraBody }) {
  return {
    model: config.model,
    ...(Number.isFinite(Number(temperature)) ? { temperature: Number(temperature) } : {}),
    ...(Number.isFinite(Number(maxTokens)) && Number(maxTokens) > 0 ? { max_tokens: Number(maxTokens) } : {}),
    ...(responseFormat ? { response_format: responseFormat } : {}),
    messages,
    ...extraBody
  };
}

function createModelHttpError(label, status) {
  const error = new Error(`${label} HTTP ${status}`);
  error.status = Number(status) || 0;
  return error;
}

function createSignalWithTimeout(parentSignal, timeoutMs) {
  const controller = new AbortController();
  let timeoutReached = false;
  const abortFromParent = () => controller.abort(parentSignal?.reason);
  if (parentSignal?.aborted) abortFromParent();
  else parentSignal?.addEventListener?.("abort", abortFromParent, { once: true });
  const timer = setTimeout(() => {
    timeoutReached = true;
    controller.abort();
  }, Math.max(1, Number(timeoutMs) || 1));
  return {
    signal: controller.signal,
    timedOut: () => timeoutReached,
    clear() {
      clearTimeout(timer);
      parentSignal?.removeEventListener?.("abort", abortFromParent);
    }
  };
}

module.exports = {
  buildRequestBody,
  createModelHttpError,
  createSignalWithTimeout,
  executeModelRequest
};
