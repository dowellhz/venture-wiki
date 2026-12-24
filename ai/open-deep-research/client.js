"use strict";

const { Result } = require("../../shared/result.js");
const { DEFAULT_OPEN_DEEP_RESEARCH_ASSISTANT_ID } = require("../../shared/runtime-config/constants.js");
const { createHeartbeat } = require("./heartbeat.js");
const { extractFinalReport, extractReportCompletion } = require("./report-extractor.js");
const { extractFigures, extractSources } = require("./source-extractor.js");
const { extractResearchProgress } = require("./progress-extractor.js");
const { inspectResearchExecution } = require("./execution-state.js");
const { createOpenDeepResearchRunRuntime } = require("./run-runtime.js");
const { createOpenDeepResearchClientRuntime } = require("./client-runtime.js");
const { buildRunPayload } = require("./run-payload.js");
const {
  checkpointCompleted,
  checkpointRecoveryExhausted,
  checkpointRecoveryStarted,
  checkpointRunCreated,
  checkpointThreadCreated,
  checkpointTimedOut
} = require("./checkpoint-service.js");
const {
  createOpenDeepResearchTimeoutError,
  createRecoveryExhaustedError,
  wrapOpenDeepResearchError
} = require("./client-error.js");
const {
  DEFAULT_MAX_MISSING_STATE_RECOVERIES,
  decideMissingStateRecovery
} = require("./resume-recovery-policy.js");
const { inspectOpenDeepResearchTransportError } = require("./transport-error-policy.js");
const { createOpenDeepResearchTokenUsageRecorder } = require("./token-usage-recorder.js");

const DEFAULT_COMPLETION_GRACE_MS = 2 * 60 * 1000;

function createOpenDeepResearchClient(options = {}) {
  const {
    readRuntimeEnv = () => undefined,
    getModelConfig = null,
    modelRole = "main",
    fetchImpl = fetch,
    signalWithTimeout,
    isAbortError = () => false,
    durability = "sync",
    completionGraceMs = DEFAULT_COMPLETION_GRACE_MS,
    maxMissingStateRecoveries = DEFAULT_MAX_MISSING_STATE_RECOVERIES,
    pollRetryPolicy = {},
    pollRequestTimeoutMs
  } = options;
  const recordResearchUsage = createOpenDeepResearchTokenUsageRecorder({ ...options, getModelConfig, modelRole });
  const clientRuntime = createConfiguredClientRuntime(options, fetchImpl, pollRequestTimeoutMs);
  const {
    currentAssistant,
    currentBaseUrl,
    currentTimeoutMs,
    getJson,
    postJson
  } = clientRuntime;
  const runRuntime = createOpenDeepResearchRunRuntime({
    getJson,
    fetchImpl,
    getBaseUrl: currentBaseUrl,
    getTimeoutMs: currentTimeoutMs,
    getCompletionGraceMs: () => Math.max(0, Number(completionGraceMs) || 0),
    signalWithTimeout,
    pollRetryPolicy
  });
  const testConnection = createOpenDeepResearchConnectionTester({
    currentAssistant,
    currentBaseUrl,
    currentTimeoutMs,
    isEnabled,
    postJson,
    runRuntime,
    signalWithTimeout
  });

  function isEnabled() {
    return Boolean(currentBaseUrl());
  }

  function getRevision() {
    return JSON.stringify({
      baseUrl: String(currentBaseUrl()),
      assistantId: String(currentAssistant())
    });
  }

  async function runResearch({
    prompt,
    input = null,
    config = null,
    signal = null,
    checkpoint = null,
    resume = null,
    onHeartbeat = null,
    cleanupThread = false,
    preserveResumableThread = false,
    preserveUnverifiedReport = false,
    usageDomain = "行业研究",
    usageOperation = "open_deep_research",
    heartbeatMs = Number(readRuntimeEnv("OPEN_DEEP_RESEARCH_HEARTBEAT_MS") || 60 * 1000)
  } = {}) {
    if (!isEnabled()) throw new Error("Open Deep Research 未配置：缺少 OPEN_DEEP_RESEARCH_API_URL");
    const content = String(prompt || "").trim();
    if (!content && !input) throw new Error("Open Deep Research prompt 不能为空");
    const currentAssistantId = currentAssistant();
    const requestSignal = signalWithTimeout
      ? signalWithTimeout(signal, currentTimeoutMs() + Math.max(0, Number(completionGraceMs) || 0))
      : { signal, clear() {} };
    let activeThreadId = String(resume?.threadId || "").trim();
    let activeRunId = String(resume?.runId || "").trim();
    let preserveThreadForResume = false;
    const heartbeat = createHeartbeat({
      onHeartbeat,
      heartbeatMs,
      checkpoint,
      assistantId: currentAssistantId,
      probe: createResearchHeartbeatProbe(getJson, requestSignal.signal)
    });
    try {
      heartbeat.update({ assistantId: resume?.assistantId || currentAssistantId });
      const resumeThreadId = String(resume?.threadId || "").trim();
      let recovery = null;
      if (resumeThreadId) {
        try {
          const resumedResult = await waitForResumedResearch({
            runRuntime,
            resumeThreadId,
            resume,
            currentAssistantId,
            signal: requestSignal.signal,
            heartbeat,
            preserveUnverifiedReport
          });
          await recordResearchUsage(resumedResult, {
            usageDomain,
            usageOperation
          });
          return resumedResult;
        } catch (error) {
          const decision = decideMissingStateRecovery({
            error,
            resume,
            maxRecoveries: maxMissingStateRecoveries
          });
          if (decision.matched) {
            activeThreadId = "";
            activeRunId = "";
          }
          if (!decision.ok) {
            if (decision.matched) {
              await checkpointRecoveryExhausted(checkpoint, decision, currentAssistantId);
              heartbeat.update({ status: "missing_checkpoint_recovery_exhausted" });
              await heartbeat.beat({ skipProbe: true });
              throw createRecoveryExhaustedError(decision);
            }
            throw error;
          }
          recovery = decision;
          heartbeat.stop();
          heartbeat.update({
            threadId: "",
            runId: "",
            status: "recovering_missing_checkpoint"
          });
          await checkpointRecoveryStarted(checkpoint, decision, currentAssistantId);
          await heartbeat.beat({ skipProbe: true });
        }
      }
      const thread = await postJson("/threads", {}, requestSignal.signal);
      const threadId = thread.thread_id || thread.threadId || thread.id;
      if (!threadId) throw new Error("Open Deep Research 未返回 thread_id");
      activeThreadId = threadId;
      await checkpointThreadCreated(checkpoint, threadId, currentAssistantId);
      heartbeat.update({ threadId, assistantId: currentAssistantId, status: "thread_created" });
      const runPayload = buildRunPayload({
        assistantId: currentAssistantId,
        content,
        input,
        config,
        getModelConfig,
        readRuntimeEnv,
        modelRole,
        durability
      });
      heartbeat.start();
      const submittedRun = await postJson(
        `/threads/${encodeURIComponent(threadId)}/runs`,
        runPayload,
        requestSignal.signal
      );
      const runId = String(submittedRun?.run_id || submittedRun?.runId || submittedRun?.id || "").trim();
      activeRunId = runId;
      if (runId) {
        await checkpointRunCreated(checkpoint, threadId, runId, currentAssistantId);
        heartbeat.update({ runId, status: "run_submitted" });
      }
      const result = extractFinalReport(submittedRun)
        ? submittedRun
        : await runRuntime.waitForBackgroundResearch({
            threadId,
            runId,
            signal: requestSignal.signal,
            heartbeat
          });
      heartbeat.update(extractResearchProgress(result));
      await heartbeat.beat({ skipProbe: true });
      heartbeat.stop();
      const report = extractFinalReport(result);
      if (!report) throw new Error("Open Deep Research 未返回可用报告正文");
      const execution = assertResearchExecutionComplete(result, { preserveUnverifiedReport });
      const completion = extractReportCompletion(result, report);
      await checkpointCompleted(checkpoint, threadId, runId, currentAssistantId, report.length, completion);
      const completedResult = {
        threadId,
        runId,
        assistantId: currentAssistantId,
        report,
        completion,
        execution,
        sources: extractSources(result, report),
        figures: extractFigures(result),
        ...(recovery ? {
          recoveredFromMissingCheckpoint: true,
          recoveryCount: recovery.recoveryCount,
          previousThreadId: recovery.previousThreadId,
          previousRunId: recovery.previousRunId
        } : {})
      };
      await recordResearchUsage(completedResult, {
        usageDomain,
        usageOperation
      });
      return completedResult;
    } catch (error) {
      const transport = inspectOpenDeepResearchTransportError(error);
      const retryable = transport.retryable || error?.retryable === true;
      preserveThreadForResume = Boolean(
        preserveResumableThread
        && activeThreadId
        && (retryable || requestSignal?.timedOut?.())
      );
      if (retryable && activeThreadId) {
        heartbeat.update({ status: "transport_retry_exhausted", transport });
        await heartbeat.beat({ skipProbe: true });
      } else {
        await runRuntime.cancelRunBestEffort(activeThreadId, activeRunId);
      }
      if (isAbortError(error)) {
        await rethrowResearchAbort({
          error,
          requestSignal,
          timeoutMs: currentTimeoutMs() + Math.max(0, Number(completionGraceMs) || 0),
          checkpoint,
          threadId: activeThreadId,
          runId: activeRunId,
          assistantId: currentAssistantId
        });
      }
      throw wrapOpenDeepResearchError(error);
    } finally {
      heartbeat.stop();
      requestSignal.clear?.();
      if (cleanupThread && !preserveThreadForResume) {
        await runRuntime.deleteThreadBestEffort(activeThreadId);
      }
    }
  }

  return { isEnabled, getRevision, testConnection, runResearch };
}

async function waitForResumedResearch({
  runRuntime,
  resumeThreadId,
  resume,
  currentAssistantId,
  signal,
  heartbeat,
  preserveUnverifiedReport = false
}) {
  const runId = String(resume?.runId || "").trim();
  heartbeat.update({
    threadId: resumeThreadId,
    runId,
    status: runId ? "waiting_for_existing_run" : "waiting_for_existing_thread"
  });
  heartbeat.start();
  const result = runId
    ? await runRuntime.waitForBackgroundResearch({
        threadId: resumeThreadId,
        runId,
        signal,
        heartbeat
      })
    : await runRuntime.waitForThreadFinalReport(resumeThreadId, signal, heartbeat);
  const report = extractFinalReport(result);
  if (!report) throw new Error("Open Deep Research 已有 thread 未返回可用报告正文");
  const execution = assertResearchExecutionComplete(result, { preserveUnverifiedReport });
  const completion = extractReportCompletion(result, report);
  heartbeat.stop();
  return {
    threadId: resumeThreadId,
    runId,
    assistantId: resume?.assistantId || currentAssistantId,
    report,
    completion,
    execution,
    sources: extractSources(result, report),
    figures: extractFigures(result),
    recovered: true
  };
}

async function rethrowResearchAbort({
  error,
  requestSignal,
  timeoutMs,
  checkpoint,
  threadId,
  runId,
  assistantId
} = {}) {
  if (!requestSignal?.timedOut?.()) throw error;
  await checkpointTimedOut(checkpoint, threadId, runId, assistantId, timeoutMs);
  throw createOpenDeepResearchTimeoutError(timeoutMs);
}

function createConfiguredClientRuntime(options, fetchImpl, pollRequestTimeoutMs) {
  const { readRuntimeEnv = () => undefined } = options;
  const hasInitialBaseUrl = Object.prototype.hasOwnProperty.call(options, "baseUrl");
  const hasInitialAssistantId = Object.prototype.hasOwnProperty.call(options, "assistantId");
  const hasInitialTimeoutMs = Object.prototype.hasOwnProperty.call(options, "timeoutMs");
  return createOpenDeepResearchClientRuntime({
    fetchImpl,
    hasInitialBaseUrl,
    hasInitialAssistantId,
    hasInitialTimeoutMs,
    initialBaseUrl: hasInitialBaseUrl ? String(options.baseUrl || "").trim() : "",
    initialAssistantId: hasInitialAssistantId ? String(options.assistantId || "").trim() : "",
    initialTimeoutMs: hasInitialTimeoutMs ? Number(options.timeoutMs || 0) : 0,
    pollRequestTimeoutMs,
    getConfiguredBaseUrl: () => String(readRuntimeEnv("OPEN_DEEP_RESEARCH_API_URL") || "").trim(),
    getConfiguredAssistantId: () => String(readRuntimeEnv("OPEN_DEEP_RESEARCH_ASSISTANT_ID") || "").trim() || DEFAULT_OPEN_DEEP_RESEARCH_ASSISTANT_ID,
    getConfiguredTimeoutMs: () => readRuntimeEnv("OPEN_DEEP_RESEARCH_TIMEOUT_MS"),
    getConfiguredPollRequestTimeoutMs: () => (
      readRuntimeEnv("OPEN_DEEP_RESEARCH_POLL_REQUEST_TIMEOUT_MS")
    )
  });
}

function createResearchHeartbeatProbe(getJson, signal) {
  return async ({ threadId, runId }) => {
    if (!threadId) return null;
    if (runId) {
      const run = await getJson(
        `/threads/${encodeURIComponent(threadId)}/runs/${encodeURIComponent(runId)}`,
        signal
      );
      return { runStatus: String(run?.status || "").trim().toLowerCase() };
    }
    const state = await getJson(`/threads/${encodeURIComponent(threadId)}/state`, signal);
    return extractResearchProgress(state);
  };
}

function createOpenDeepResearchConnectionTester({
  currentAssistant,
  currentBaseUrl,
  currentTimeoutMs,
  isEnabled,
  postJson,
  runRuntime,
  signalWithTimeout
} = {}) {
  return async function testConnection({ signal = null } = {}) {
    if (!isEnabled()) return Result.fail("未配置 OPEN_DEEP_RESEARCH_API_URL");
    const started = Date.now();
    const cleanBaseUrl = currentBaseUrl();
    const currentAssistantId = currentAssistant();
    let threadId = "";
    const requestSignal = signalWithTimeout
      ? signalWithTimeout(signal, Math.min(currentTimeoutMs(), 15000))
      : { signal, clear() {} };
    try {
      const thread = await postJson("/threads", {}, requestSignal.signal);
      threadId = thread.thread_id || thread.threadId || thread.id;
      if (!threadId) throw new Error("未返回 thread_id");
      return {
        ok: true,
        latencyMs: Date.now() - started,
        baseUrl: cleanBaseUrl,
        assistantId: currentAssistantId,
        threadId
      };
    } catch (error) {
      return {
        ok: false,
        latencyMs: Date.now() - started,
        baseUrl: cleanBaseUrl,
        assistantId: currentAssistantId,
        error: error.message || String(error)
      };
    } finally {
      requestSignal.clear?.();
      await runRuntime.deleteThreadBestEffort(threadId);
    }
  };
}

function assertResearchExecutionComplete(result = {}, { preserveUnverifiedReport = false } = {}) {
  const execution = inspectResearchExecution(result);
  const issues = [];
  if (execution.pendingToolCalls.length) {
    const names = execution.pendingToolCalls.map((call) => call.name).join("、");
    issues.push(`研究任务未完整回收：仍有 ${execution.pendingToolCalls.length} 个待处理任务（${names}）`);
  }
  if (execution.failedToolCalls.length && execution.successfulResearchCalls === 0) {
    issues.push(`研究任务没有取得可用证据：${execution.failedToolCalls[0].error}`);
  }
  if (issues.length && !preserveUnverifiedReport) throw new Error(issues[0]);
  return {
    ...execution,
    complete: issues.length === 0,
    issues
  };
}

module.exports = {
  createOpenDeepResearchClient
};
