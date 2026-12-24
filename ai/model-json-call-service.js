const { observeModelCall } = require("../shared/model-call-observation.js");
const { recordTiming } = require("../shared/timing-service.js");
const { sleep, withRetry } = require("../shared/retry.js");
const { isRetryableModelError } = require("../shared/model-error-policy.js");
const { limitTimeoutToOperationBudget } = require("../shared/operation-time-budget.js");
const { withHardTimeout: runWithHardTimeout } = require("../shared/hard-timeout.js");

async function callModelWithRetry({
  label,
  operation,
  timeoutMs,
  context,
  signalWithTimeout,
  appendAuditEvent,
  auditMeta = {},
  maxAttempts: requestedMaxAttempts,
  retryDelayMs: requestedRetryDelayMs,
  hardTimeoutGraceMs: requestedHardTimeoutGraceMs,
  readRuntimeEnv = () => "",
  run
}) {
  const maxAttempts = Math.max(1, Number(
    requestedMaxAttempts || readRuntimeEnv("DEEPSEEK_MODEL_MAX_ATTEMPTS") || 2
  ));
  const retryDelayMs = Math.max(0, Number(
    requestedRetryDelayMs ?? readRuntimeEnv("DEEPSEEK_MODEL_RETRY_DELAY_MS") ?? 3000
  ));
  const hardTimeoutGraceMs = Math.max(1, Number(
    requestedHardTimeoutGraceMs ?? readRuntimeEnv("DEEPSEEK_MODEL_HARD_TIMEOUT_GRACE_MS") ?? 500
  ));
  let attempt = 0;
  const failures = [];
  const runWithRetry = withRetry(async () => {
    attempt += 1;
    context.signal?.throwIfAborted?.();
    const effectiveTimeoutMs = limitTimeoutToOperationBudget(context, timeoutMs);
    const startedAt = new Date().toISOString();
    const startedMs = Date.now();
    try {
      const result = await runModelJsonAttempt({
        label,
        timeoutMs: effectiveTimeoutMs,
        context,
        signalWithTimeout,
        hardTimeoutGraceMs,
        run
      });
      await recordModelTiming({
        appendAuditEvent,
        context,
        operation,
        label,
        auditMeta,
        attempt,
        maxAttempts,
        timeoutMs: effectiveTimeoutMs,
        startedAt,
        startedMs,
        status: "success"
      });
      return result;
    } catch (error) {
      await recordModelTiming({
        appendAuditEvent,
        context,
        operation,
        label,
        auditMeta,
        attempt,
        maxAttempts,
        timeoutMs: effectiveTimeoutMs,
        startedAt,
        startedMs,
        status: "failed",
        error
      });
      const failure = modelFailureDetail(error, {
        operation,
        label,
        context,
        auditMeta,
        attempt,
        maxAttempts
      });
      failures.push(failure);
      await safeAppendAuditEvent(appendAuditEvent, failure.eventType, failure.detail);
      throw error;
    }
  }, {
    maxAttempts,
    baseDelayMs: retryDelayMs,
    backoff: "fixed",
    shouldRetry: (error) => isRetryableModelError(error, { aborted: context.signal?.aborted }),
    sleep: (delayMs) => sleep(delayMs, context.signal),
    onRetry: async ({ attempt: failedAttempt, nextAttempt, error }) => {
      await safeAppendAuditEvent(appendAuditEvent, "model.deepseek.request_retry", {
        actor: "系统",
        operation,
        label,
        attempt: failedAttempt,
        nextAttempt,
        maxAttempts,
        reason: error.message,
        ...auditMeta
      });
      safeReportProgress(context, {
        stage: "field-update",
        stageIndex: 2,
        fieldKind: auditMeta.group ? "group" : (auditMeta.field ? "section" : ""),
        field: auditMeta.group || auditMeta.field || "",
        status: "retrying",
        message: `${label} 请求超时或失败，正在第 ${nextAttempt}/${maxAttempts} 次重试。`,
        detail: error.message
      });
    }
  });
  try {
    const result = await runWithRetry();
    if (failures.length > 0) {
      const latest = failures.at(-1);
      await safeAppendAuditEvent(appendAuditEvent, recoveredEventType(latest.eventType), {
        ...latest.detail,
        status: "recovered",
        recoveredAtAttempt: attempt,
        issueCount: failures.length
      });
    }
    return result;
  } catch (error) {
    const latest = failures.at(-1) || modelFailureDetail(error, {
      operation,
      label,
      context,
      auditMeta,
      attempt: Math.max(1, attempt),
      maxAttempts
    });
    await safeAppendAuditEvent(appendAuditEvent, exhaustedEventType(latest.eventType), {
      ...latest.detail,
      status: "exhausted",
      attempts: Math.max(1, attempt),
      issueCount: Math.max(1, failures.length),
      finalDisposition: "returned_failure"
    });
    throw error;
  }
}

const callModelJsonWithRetry = callModelWithRetry;

async function recordModelTiming({
  appendAuditEvent,
  context = {},
  operation = "",
  label = "",
  auditMeta = {},
  attempt = 1,
  maxAttempts = 1,
  timeoutMs = 0,
  startedAt = "",
  startedMs = Date.now(),
  status = "success",
  error = null
} = {}) {
  await observeModelCall(context, "MODEL_TIMING_RECORD_FAILED", () => recordTiming(appendAuditEvent, "model.deepseek.request_timing", {
    operation,
    label,
    context,
    meta: {
      actor: "DeepSeek",
      attempt,
      maxAttempts,
      timeoutMs,
      ...auditMeta
    },
    startedAt,
    startedMs,
    status,
    error
  }));
}

async function runModelJsonAttempt({ label, timeoutMs, context, signalWithTimeout, hardTimeoutGraceMs = 500, run }) {
  const request = signalWithTimeout(context.signal, timeoutMs);
  try {
    try {
      return await withHardTimeout(
        () => run(request.signal),
        Number(timeoutMs) + hardTimeoutGraceMs,
        `${label} hard timeout after ${timeoutMs}ms`
      );
    } catch (error) {
      if (request.timedOut?.() && !context.signal?.aborted && error?.name === "AbortError") {
        throw createModelRequestTimeoutError(label, timeoutMs, error);
      }
      throw error;
    }
  } finally {
    request.clear();
  }
}

function withHardTimeout(run, timeoutMs, message) {
  return runWithHardTimeout(run, timeoutMs, message, { code: "MODEL_REQUEST_TIMEOUT" });
}

function createModelRequestTimeoutError(label, timeoutMs, cause = null) {
  const error = new Error(`${label} timeout after ${timeoutMs}ms`, cause ? { cause } : undefined);
  error.name = "ModelRequestTimeoutError";
  error.code = "MODEL_REQUEST_TIMEOUT";
  return error;
}

function modelFailureDetail(error, {
  operation = "",
  label = "",
  context = {},
  auditMeta = {},
  attempt = 1,
  maxAttempts = 1
} = {}) {
  const structuredJson = error?.code === "MODEL_JSON_PARSE_FAILED";
  return {
    eventType: structuredJson ? "model.structured_json.issue" : "model.request.issue",
    detail: {
      actor: "系统",
      operation,
      label,
      status: "failed",
      jobId: context.jobId || context.job?.id || auditMeta.jobId || "",
      companyName: auditMeta.companyName || auditMeta.title || "",
      attempt,
      maxAttempts,
      issueType: structuredJson ? error.issueType : classifyRequestIssue(error, context),
      reason: error?.message || String(error),
      responseChars: Number(error?.responseChars || 0),
      responseHash: String(error?.responseHash || ""),
      responsePreview: String(error?.responsePreview || ""),
      repairAttempted: Boolean(error?.repairAttempted),
      ...auditMeta
    }
  };
}

function classifyRequestIssue(error, context = {}) {
  const message = String(error?.message || error || "").toLowerCase();
  if (context.signal?.aborted || error?.name === "AbortError") return "aborted";
  if (message.includes("timeout")) return "timeout";
  if (/\bhttp\s+\d{3}\b/u.test(message)) return "http_error";
  return "request_failure";
}

function recoveredEventType(issueEventType) {
  return issueEventType.replace(/\.issue$/u, ".recovered");
}

function exhaustedEventType(issueEventType) {
  return issueEventType.replace(/\.issue$/u, ".exhausted");
}

async function safeAppendAuditEvent(appendAuditEvent, type, detail) {
  if (typeof appendAuditEvent !== "function") return null;
  return Promise.resolve().then(() => appendAuditEvent(type, detail)).catch(() => null);
}

function safeReportProgress(context = {}, event = {}) {
  try {
    context.reportProgress?.(event);
  } catch {
    // Progress observers are non-critical and must not change model retry semantics.
  }
}

module.exports = {
  callModelWithRetry,
  callModelJsonWithRetry,
  classifyRequestIssue,
  createModelRequestTimeoutError,
  modelFailureDetail,
  runModelJsonAttempt,
  withHardTimeout,
  sleep
};
