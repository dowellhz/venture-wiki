"use strict";

const { createWikiRepository } = require("../repositories/wiki-repository.js");
const { createEntryRegenerationStateAdapter } = require("../storage/local/entry-regeneration-state-adapter.js");

function createEntryRegenerationPersistenceService({
  postgresWikiStore = null,
  readWorkflowResponseState,
  appendAuditEvent = async () => {},
  writeState,
  readState,
  approveDraftInState,
  appendRegenerationCoverageAudit,
  sanitizePublishedCompanyIntroAfterRegeneration,
  synchronizePublishedCompanyEvidence,
  companyProfileV2Options = {},
  canUseRegenerationRepository = () => false,
  localStateAdapter = null,
  allowLocalStateFallback = true
} = {}) {
  const stateAdapter = allowLocalStateFallback
    ? (localStateAdapter || createEntryRegenerationStateAdapter({
        readState,
        writeState,
        appendAuditEvent,
        approveDraftInState,
        appendRegenerationCoverageAudit,
        sanitizePublishedCompanyIntroAfterRegeneration,
        synchronizePublishedCompanyEvidence,
        companyProfileV2Options
      }))
    : null;

  async function readRegenerationState(payload = {}) {
    const repositoryAvailable = canUseRegenerationRepository(payload);
    if (repositoryAvailable) {
      const state = await postgresWikiStore.readEntrySourceState(payload.entryId);
      state.__repositoryBackedRegeneration = true;
      return state;
    }
    if (postgresWikiStore?.isEnabled?.() || !stateAdapter) throw repositoryRequiredError("regeneration read");
    return stateAdapter.readRegenerationState(payload);
  }

  async function persistRegenerationState({
    state,
    payload,
    originalEntryId,
    draft,
    workingSources,
    pipelineItem,
    entrySourceIdsForDraftQueue,
    autoApprove,
    approval,
    previousEntrySnapshot
  }) {
    if (state.__repositoryBackedRegeneration && !autoApprove) {
      const repo = createWikiRepository(state);
      const entry = repo.findEntryById(originalEntryId);
      if (!entry) throw new Error("Entry changed during regeneration; cannot commit generated draft.");
      const commit = await postgresWikiStore.commitRegenerationDraftState({
        entry,
        expectedEntryRevision: previousEntrySnapshot?.entryRevision,
        sources: state.sources || [],
        draft,
        pipelineItem
      });
      if (!commit?.ok && commit?.contentRetained) {
        return {
          ...commit,
          state: await readWorkflowResponseState(state),
          entryId: originalEntryId,
          draftId: commit.retainedDraftId || draft.id,
          autoApproved: false
        };
      }
      if (!commit?.ok) throw Object.assign(
        new Error(commit?.error || "Regeneration commit failed"),
        commit?.code ? { code: commit.code } : {}
      );
      return {
        ok: true,
        state: await readWorkflowResponseState(state),
        entryId: originalEntryId,
        autoApproved: false
      };
    }
    if (!stateAdapter) throw repositoryRequiredError("regeneration persistence");
    return stateAdapter.persistRegenerationState({
      state,
      payload,
      originalEntryId,
      draft,
      workingSources,
      pipelineItem,
      entrySourceIdsForDraftQueue,
      autoApprove,
      approval,
      previousEntrySnapshot
    });
  }

  return {
    readRegenerationState,
    persistRegenerationState,
    replayRegenerationOnLatestState: stateAdapter?.replayRegenerationOnLatestState || null
  };
}

function repositoryRequiredError(operation) {
  return Object.assign(
    new Error(`Entry ${operation} repository is unavailable; full-state fallback is disabled.`),
    { code: "ENTRY_WORKFLOW_REPOSITORY_REQUIRED", retryable: false }
  );
}

module.exports = {
  createEntryRegenerationPersistenceService
};
