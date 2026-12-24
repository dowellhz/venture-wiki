"use strict";

function createEntryWorkflowActionStateAdapters({
  readState,
  writeState,
  now,
  vectorStore,
  autoFixDraftStateAdapter,
  sourceRefStateAdapter,
  deleteStateAdapter,
  rejectDraftStateAdapter
} = {}) {
  if (typeof readState !== "function" || typeof writeState !== "function") {
    return {
      stateWriter: null,
      sourceRef: null,
      autoFixDraft: null,
      deleteEntry: null,
      rejectDraft: null
    };
  }
  return {
    stateWriter: { write: writeState },
    sourceRef: typeof sourceRefStateAdapter === "function"
      ? sourceRefStateAdapter({ readState, writeState, now, vectorStore })
      : null,
    autoFixDraft: typeof autoFixDraftStateAdapter === "function"
      ? autoFixDraftStateAdapter({ readState, writeState })
      : null,
    deleteEntry: typeof deleteStateAdapter === "function"
      ? deleteStateAdapter({ readState, writeState, now, vectorStore })
      : null,
    rejectDraft: typeof rejectDraftStateAdapter === "function"
      ? rejectDraftStateAdapter({ readState, writeState })
      : null
  };
}

module.exports = {
  createEntryWorkflowActionStateAdapters
};
