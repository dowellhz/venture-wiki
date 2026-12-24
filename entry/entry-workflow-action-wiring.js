"use strict";

function createEntryWorkflowActions({
  autoFixDraftService,
  sourceRefActionService,
  deleteActionService,
  rejectDraftActionService,
  autoFixDeps,
  sourceRefDeps,
  deleteDeps,
  rejectDeps
} = {}) {
  const autoFix = autoFixDraftService(autoFixDeps);
  const sourceRef = sourceRefActionService(sourceRefDeps);
  const deleteAction = deleteActionService(deleteDeps);
  const rejectAction = rejectDraftActionService(rejectDeps);
  return {
    autoFixDraft: autoFix.autoFixDraft,
    applyAutoFixDraftRecords: autoFix.applyAutoFixDraftRecords,
    appendAutoFixAudit: autoFix.appendAutoFixAudit,
    removeEntrySourceRef: sourceRef.removeEntrySourceRef,
    ignoreEntrySourceWarning: sourceRef.ignoreEntrySourceWarning,
    deleteEntry: deleteAction.deleteEntry,
    rejectDraft: rejectAction.rejectDraft
  };
}

module.exports = {
  createEntryWorkflowActions
};
