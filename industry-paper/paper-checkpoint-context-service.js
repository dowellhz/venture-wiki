"use strict";

function createPaperCheckpointContext({
  context = {},
  paper = {},
  persistPaper = async () => {}
} = {}) {
  const persisted = readPaperCheckpoint(paper);
  const wrapped = {
    ...context,
    checkpointData: mergeCheckpoint(persisted, context.checkpointData)
  };
  wrapped.checkpoint = async (patch = {}) => {
    if (typeof context.checkpoint === "function") await context.checkpoint(patch);
    wrapped.checkpointData = mergeCheckpoint(wrapped.checkpointData, patch);
    context.checkpointData = mergeCheckpoint(context.checkpointData, patch);
    paper.data = {
      ...(paper.data && typeof paper.data === "object" ? paper.data : {}),
      workflowCheckpoint: wrapped.checkpointData
    };
    await persistPaper(paper);
  };
  return wrapped;
}

function readPaperCheckpoint(paper = {}) {
  const value = paper.data?.workflowCheckpoint;
  return value && typeof value === "object" ? value : {};
}

function mergeCheckpoint(base, patch) {
  return {
    ...(base && typeof base === "object" ? base : {}),
    ...(patch && typeof patch === "object" ? patch : {})
  };
}

module.exports = {
  createPaperCheckpointContext,
  readPaperCheckpoint
};
