"use strict";

async function checkpointRecoveryStarted(checkpoint, recovery, assistantId) {
  const updatedAt = new Date().toISOString();
  await checkpoint?.({
    openDeepResearch: {
      threadId: "",
      runId: "",
      assistantId,
      status: "recovering_missing_checkpoint",
      recoveryCount: recovery.recoveryCount,
      recoveryReason: recovery.recoveryReason,
      previousThreadId: recovery.previousThreadId,
      previousRunId: recovery.previousRunId,
      recoveryStartedAt: updatedAt,
      updatedAt
    }
  });
}

async function checkpointRecoveryExhausted(checkpoint, recovery, assistantId) {
  await checkpoint?.({
    openDeepResearch: {
      threadId: recovery.previousThreadId || "",
      runId: recovery.previousRunId || "",
      assistantId,
      status: "missing_checkpoint_recovery_exhausted",
      recoveryCount: recovery.recoveryCount,
      recoveryReason: "remote_checkpoint_missing",
      recoveryError: recovery.error,
      updatedAt: new Date().toISOString()
    }
  });
}

async function checkpointRunCreated(checkpoint, threadId, runId, assistantId) {
  await checkpoint?.({
    openDeepResearch: {
      threadId,
      runId,
      assistantId,
      status: "run_submitted",
      updatedAt: new Date().toISOString()
    }
  });
}

async function checkpointThreadCreated(checkpoint, threadId, assistantId) {
  await checkpoint?.({
    openDeepResearch: {
      threadId,
      assistantId,
      status: "thread_created",
      updatedAt: new Date().toISOString()
    }
  });
}

async function checkpointTimedOut(checkpoint, threadId, runId, assistantId, timeoutMs) {
  await checkpoint?.({
    openDeepResearch: {
      threadId,
      runId,
      assistantId,
      status: "timed_out",
      timeoutMs,
      retryable: true,
      updatedAt: new Date().toISOString()
    }
  });
}

async function checkpointCompleted(
  checkpoint,
  threadId,
  runId,
  assistantId,
  reportLength,
  completion = {}
) {
  await checkpoint?.({
    openDeepResearch: {
      threadId,
      runId,
      assistantId,
      status: "completed",
      reportLength,
      completion,
      updatedAt: new Date().toISOString()
    }
  });
}

module.exports = {
  checkpointCompleted,
  checkpointRecoveryExhausted,
  checkpointRecoveryStarted,
  checkpointRunCreated,
  checkpointThreadCreated,
  checkpointTimedOut
};
