"use strict";

const { withRetry } = require("../../shared/retry.js");

function createAgenticResearchRunner({
  openDeepResearchClient,
  retryOptions = {}
} = {}) {
  function isEnabled() {
    return Boolean(openDeepResearchClient?.isEnabled?.());
  }

  async function run({
    prompt,
    signal,
    checkpoint,
    resume,
    onProgress,
    progressStage = "deep-research",
    progressStageIndex = 2,
    usageDomain = "内容与演示",
    usageOperation = "agentic_open_deep_research",
    formatProgress = defaultProgressMessage
  } = {}) {
    if (!isEnabled()) throw new Error("Open Deep Research 未启用");
    const observedProgress = emptyResearchProgress();
    const execute = withRetry(() => openDeepResearchClient.runResearch({
      prompt,
      signal,
      checkpoint,
      resume,
      usageDomain,
      usageOperation,
      heartbeatMs: 15_000,
      onHeartbeat: (heartbeat = {}) => {
        mergeResearchProgress(observedProgress, heartbeat.progress);
        onProgress?.({
          stage: progressStage,
          stageIndex: progressStageIndex,
          status: heartbeat.status || "researching",
          message: formatProgress(heartbeat.progress),
          detail: heartbeat.threadId ? `ODR thread: ${heartbeat.threadId}` : "",
          researchProgress: heartbeat.progress || null
        });
      }
    }), {
      maxAttempts: Number(retryOptions.maxAttempts || 3),
      baseDelayMs: Number(retryOptions.baseDelayMs ?? 1500),
      maxDelayMs: Number(retryOptions.maxDelayMs ?? 5000),
      signal,
      ...(typeof retryOptions.sleep === "function" ? { sleep: retryOptions.sleep } : {}),
      shouldRetry: isRetryableAgenticResearchError,
      onRetry: ({ nextAttempt, maxAttempts, error }) => onProgress?.({
        stage: progressStage,
        stageIndex: progressStageIndex,
        status: "retrying",
        message: `深度研究连接失败，正在自动进行第 ${nextAttempt}/${maxAttempts} 次尝试。`,
        detail: error.message || String(error)
      })
    });
    const result = await execute();
    return { ...result, researchProgress: observedProgress };
  }

  return { isEnabled, run };
}

function isRetryableAgenticResearchError(error) {
  const message = String(error?.message || error || "");
  if (error?.name === "AbortError" || /aborted|cancelled|canceled/i.test(message)) return false;
  if (/\b(?:400|401|403|404|422)\b/.test(message)) return false;
  return /fetch failed|network|timeout|timed out|ECONN|EAI_AGAIN|socket|\b429\b|\b5\d\d\b/i.test(message);
}

function defaultProgressMessage(progress = {}) {
  const notes = Number(progress?.researchNotes || 0);
  const sources = Number(progress?.discoveredSources || 0);
  const phase = String(progress?.phase || "starting");
  if (progress?.reportChars) return `深度研究报告已生成，正在处理 ${progress.reportChars} 字符内容。`;
  return `深度研究进行中：${phase}，已形成 ${notes} 组研究笔记，发现 ${sources} 个来源链接。`;
}

function emptyResearchProgress() {
  return { researchNotes: 0, discoveredSources: 0, reportChars: 0 };
}

function mergeResearchProgress(target, progress = {}) {
  for (const key of ["researchNotes", "discoveredSources", "reportChars"]) {
    target[key] = Math.max(Number(target[key] || 0), Number(progress?.[key] || 0));
  }
  return target;
}

module.exports = {
  createAgenticResearchRunner,
  defaultProgressMessage,
  emptyResearchProgress,
  isRetryableAgenticResearchError,
  mergeResearchProgress
};
