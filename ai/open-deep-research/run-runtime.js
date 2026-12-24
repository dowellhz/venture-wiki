"use strict";

const { extractFinalReport } = require("./report-extractor.js");
const { extractResearchProgress } = require("./progress-extractor.js");
const { sanitizeErrorMessage } = require("./error-utils.js");
const { sleep } = require("./runtime-utils.js");
const { withRetry } = require("../../shared/retry.js");
const { isMissingOpenDeepResearchState } = require("./http-error.js");
const {
  inspectOpenDeepResearchTransportError,
  isRetryableOpenDeepResearchTransportError,
  markOpenDeepResearchTransportRetryExhausted
} = require("./transport-error-policy.js");

function createOpenDeepResearchRunRuntime({
  getJson,
  fetchImpl,
  getBaseUrl,
  getTimeoutMs,
  getCompletionGraceMs = () => 0,
  signalWithTimeout,
  now = Date.now,
  sleepImpl = sleep,
  pollRetryPolicy = {}
} = {}) {
  async function waitForBackgroundResearch({ threadId, runId, signal, heartbeat = null }) {
    if (!runId) return waitForThreadFinalReport(threadId, signal, heartbeat);
    const started = now();
    const timeoutMs = getTimeoutMs();
    const completionGraceMs = getCompletionGraceMs();
    const deadlineMs = timeoutMs + completionGraceMs;
    let latestState = null;
    while (now() - started < deadlineMs) {
      const run = await getJsonWithRetry(
        `/threads/${encodeURIComponent(threadId)}/runs/${encodeURIComponent(runId)}`,
        signal,
        heartbeat
      );
      const status = normalizeRunStatus(run?.status);
      if (isTerminalRunStatus(status)) {
        latestState = await getJsonWithRetry(
          `/threads/${encodeURIComponent(threadId)}/state`,
          signal,
          heartbeat
        );
      }
      heartbeat?.update?.({
        runId,
        runStatus: status,
        completionGrace: now() - started >= timeoutMs,
        ...(latestState ? extractResearchProgress(latestState) : {})
      });
      await heartbeat?.beat?.({ skipProbe: true });
      const finalResult = extractFinalReport(latestState) ? latestState : run;
      const report = extractFinalReport(finalResult);
      if (isSuccessfulRunStatus(status) && report) return finalResult;
      if (isTerminalRunStatus(status)) {
        if (report) return finalResult;
        throw new Error(describeFailedRun(run, status));
      }
      await sleepImpl(5000, signal);
    }
    if (extractFinalReport(latestState)) return latestState;
    throw createIncompleteResearchError(`Open Deep Research run ${runId} 尚未生成最终报告`);
  }

  async function waitForThreadFinalReport(threadId, signal, heartbeat = null) {
    const started = now();
    const timeoutMs = getTimeoutMs();
    const completionGraceMs = getCompletionGraceMs();
    const deadlineMs = timeoutMs + completionGraceMs;
    while (now() - started < deadlineMs) {
      const latest = await getJsonWithRetry(
        `/threads/${encodeURIComponent(threadId)}/state`,
        signal,
        heartbeat
      );
      heartbeat?.update?.({
        completionGrace: now() - started >= timeoutMs,
        ...extractResearchProgress(latest)
      });
      await heartbeat?.beat?.({ skipProbe: true });
      if (extractFinalReport(latest)) return latest;
      await sleepImpl(5000, signal);
    }
    throw createIncompleteResearchError(`Open Deep Research thread ${threadId} 尚未生成最终报告`);
  }

  async function getJsonWithRetry(path, signal, heartbeat) {
    const run = withRetry(() => getJson(path, signal), {
      maxAttempts: pollRetryPolicy.maxAttempts || 4,
      baseDelayMs: pollRetryPolicy.baseDelayMs ?? 5000,
      maxDelayMs: pollRetryPolicy.maxDelayMs ?? 30000,
      backoff: "exponential",
      signal,
      sleep: sleepImpl,
      shouldRetry: isRetryablePollingError,
      onRetry: async ({ attempt, nextAttempt, maxAttempts, delayMs, error }) => {
        const transport = inspectOpenDeepResearchTransportError(error);
        heartbeat?.update?.({
          status: isMissingOpenDeepResearchState(error)
            ? "missing_state_retrying"
            : "transport_retrying",
          transport: { ...transport, attempt, nextAttempt, maxAttempts, delayMs, path }
        });
        await heartbeat?.beat?.({ skipProbe: true });
      }
    });
    try {
      return await run();
    } catch (error) {
      if (isRetryableOpenDeepResearchTransportError(error)) {
        throw markOpenDeepResearchTransportRetryExhausted(
          error,
          { ...inspectOpenDeepResearchTransportError(error), path }
        );
      }
      throw error;
    }
  }

  function isRetryablePollingError(error) {
    return isMissingOpenDeepResearchState(error)
      || isRetryableOpenDeepResearchTransportError(error);
  }

  async function deleteThreadBestEffort(threadId) {
    const normalizedThreadId = String(threadId || "").trim();
    if (!normalizedThreadId) return false;
    const cleanupSignal = signalWithTimeout
      ? signalWithTimeout(null, 10000)
      : { signal: null, clear() {} };
    try {
      const response = await fetchImpl(
        `${getBaseUrl()}/threads/${encodeURIComponent(normalizedThreadId)}`,
        {
          method: "DELETE",
          signal: cleanupSignal.signal,
          headers: { "Content-Type": "application/json" }
        }
      );
      return Boolean(response?.ok);
    } catch {
      return false;
    } finally {
      cleanupSignal.clear?.();
    }
  }

  async function cancelRunBestEffort(threadId, runId) {
    const normalizedThreadId = String(threadId || "").trim();
    const normalizedRunId = String(runId || "").trim();
    if (!normalizedThreadId || !normalizedRunId) return false;
    const cleanupSignal = signalWithTimeout
      ? signalWithTimeout(null, 10000)
      : { signal: null, clear() {} };
    try {
      const response = await fetchImpl(
        `${getBaseUrl()}/threads/${encodeURIComponent(normalizedThreadId)}`
          + `/runs/${encodeURIComponent(normalizedRunId)}/cancel?wait=false&action=interrupt`,
        {
          method: "POST",
          signal: cleanupSignal.signal,
          headers: { "Content-Type": "application/json" }
        }
      );
      return Boolean(response?.ok);
    } catch {
      return false;
    } finally {
      cleanupSignal.clear?.();
    }
  }

  return {
    cancelRunBestEffort,
    deleteThreadBestEffort,
    waitForBackgroundResearch,
    waitForThreadFinalReport
  };
}

function normalizeRunStatus(value) {
  return String(value || "").trim().toLowerCase();
}

function isSuccessfulRunStatus(status) {
  return status === "success" || status === "completed";
}

function isTerminalRunStatus(status) {
  return isSuccessfulRunStatus(status)
    || ["error", "failed", "timeout", "interrupted", "cancelled", "canceled"].includes(status);
}

function describeFailedRun(run = {}, status = "") {
  const detail = run.error || run.message || run?.kwargs?.error || "";
  return `Open Deep Research run ${run.run_id || run.id || ""} ${status || "failed"}${detail ? `：${sanitizeErrorMessage(detail)}` : ""}`;
}

function createIncompleteResearchError(message) {
  const error = new Error(message);
  error.code = "OPEN_DEEP_RESEARCH_WAIT_INCOMPLETE";
  error.retryable = true;
  return error;
}

module.exports = {
  createIncompleteResearchError,
  createOpenDeepResearchRunRuntime
};
