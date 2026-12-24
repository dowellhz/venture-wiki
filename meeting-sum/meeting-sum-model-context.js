"use strict";

function createMeetingSumModelContext(context = {}) {
  return {
    jobId: context.jobId || context.checkpointIdentity?.taskId || "",
    checkpoint: context.checkpoint,
    checkpointData: context.checkpointData,
    modelResultCheckpointLimits: context.modelResultCheckpointLimits,
    signal: context.signal,
    reportProgress: context.onProgress
  };
}

module.exports = { createMeetingSumModelContext };
