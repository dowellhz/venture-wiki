"use strict";

const { withRetry } = require("../../shared/retry.js");

async function generateMeetingPrepWithRetry({
  context,
  meetingPrepService,
  meetingPrepState,
  request
}) {
  let lastResult = null;
  const run = withRetry(async () => {
    restoreLatestMeetingPrepState(context, meetingPrepState);
    const result = await meetingPrepService.generate(request, {
      signal: context.signal,
      checkpoint: context.checkpoint,
      checkpointData: {
        ...(context.checkpointData || {}),
        meetingPrep: meetingPrepState
      },
      onProgress: (progress) => context.reportProgress?.(progress)
    });
    lastResult = result;
    if (result?.aborted && context.signal?.aborted) throw createAbortError(result.error);
    if (result?.aborted && result?.retryable) throw createRetryableAbortError(result.error);
    return result;
  }, {
    maxAttempts: 2,
    baseDelayMs: 1000,
    maxDelayMs: 1000,
    backoff: "fixed",
    signal: context.signal,
    shouldRetry: (error) => error?.retryable === true
  });
  try {
    return await run();
  } catch (error) {
    if (error?.name === "AbortError" || context.signal?.aborted) throw error;
    return retainedAbortResult(lastResult);
  }
}

function restoreLatestMeetingPrepState(context, meetingPrepState) {
  const latest = context.checkpointData?.meetingPrep;
  if (latest && typeof latest === "object") Object.assign(meetingPrepState, latest);
}

function createRetryableAbortError(message) {
  const error = new Error(message || "会前研究被临时中止");
  error.retryable = true;
  return error;
}

function createAbortError(message = "任务已终止") {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function retainedAbortResult(lastResult) {
  const error = "会前研究被临时中止，已保留当前进度，可从 checkpoint 继续重试。";
  return lastResult?.aborted
    ? { ...lastResult, error }
    : { ok: false, error, retryable: true, aborted: true };
}

module.exports = { generateMeetingPrepWithRetry };
