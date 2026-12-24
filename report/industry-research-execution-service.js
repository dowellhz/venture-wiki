"use strict";

const { withRetry } = require("../shared/retry.js");
const {
  inspectOpenDeepResearchTransportError,
  isRetryableOpenDeepResearchTransportError
} = require("../ai/public.js");

async function runIndustryOpenDeepResearch({
  openDeepResearchClient,
  request = {},
  context = {},
  appendAuditEvent = async () => {},
  audit = {},
  resume = undefined,
  retryPolicy = {}
} = {}) {
  let activeCheckpoint = mergeCheckpoint(
    context.checkpointData?.openDeepResearch,
    resume === undefined ? context.checkpointData?.openDeepResearch : resume
  );
  const checkpoint = async (patch = {}) => {
    activeCheckpoint = mergeCheckpoint(activeCheckpoint, patch.openDeepResearch);
    await context.checkpoint?.({
      ...patch,
      openDeepResearch: activeCheckpoint
    });
  };
  const execute = withRetry(() => openDeepResearchClient.runResearch({
    ...request,
    signal: context.signal,
    checkpoint,
    resume: activeCheckpoint || null
  }), {
    maxAttempts: retryPolicy.maxAttempts || 2,
    baseDelayMs: retryPolicy.baseDelayMs ?? 5000,
    maxDelayMs: retryPolicy.maxDelayMs ?? 15000,
    backoff: "exponential",
    signal: context.signal,
    sleep: retryPolicy.sleep,
    shouldRetry: isRetryableOpenDeepResearchTransportError,
    onRetry: async ({ attempt, nextAttempt, maxAttempts, delayMs, error }) => {
      const transport = inspectOpenDeepResearchTransportError(error);
      context.reportProgress?.({
        stage: audit.stage || "industry-research",
        stageIndex: 1,
        status: "warn",
        message: `研究连接中断，正在恢复同一研究任务（${nextAttempt}/${maxAttempts}）。`,
        detail: formatRetryDetail(activeCheckpoint, transport, delayMs)
      });
      await appendAuditEvent("industry.research.transport_retry", {
        actor: "Open Deep Research",
        title: audit.title || "",
        researchTemplate: audit.researchTemplate || "",
        attempt,
        nextAttempt,
        maxAttempts,
        delayMs,
        threadId: activeCheckpoint?.threadId || "",
        runId: activeCheckpoint?.runId || "",
        transport
      });
    }
  });
  return execute();
}

function mergeCheckpoint(current, patch) {
  const left = current && typeof current === "object" ? current : null;
  const right = patch && typeof patch === "object" ? patch : null;
  if (!left && !right) return null;
  return { ...(left || {}), ...(right || {}) };
}

function formatRetryDetail(checkpoint, transport, delayMs) {
  return [
    checkpoint?.threadId ? `thread ${checkpoint.threadId}` : "尚未创建 thread",
    checkpoint?.runId ? `run ${checkpoint.runId}` : "尚未创建 run",
    transport.code || (transport.status ? `HTTP ${transport.status}` : transport.message),
    `${Math.ceil(delayMs / 1000)} 秒后重试`
  ].filter(Boolean).join("；");
}

module.exports = {
  runIndustryOpenDeepResearch
};
