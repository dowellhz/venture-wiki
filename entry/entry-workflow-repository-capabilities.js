"use strict";

function createEntryWorkflowRepositoryCapabilities({
  hasInjectedWorkflowRepository = false,
  workflowRepository = null,
  postgresWikiStore = null,
  readClientState = null
} = {}) {
  function canUseSourceRefRepository() {
    return Boolean(
      postgresWikiStore?.removeEntrySourceRef
      || postgresWikiStore?.ignoreEntrySourceWarning
    );
  }

  function canUseDraftRejectRepository() {
    if (hasInjectedWorkflowRepository) return Boolean(workflowRepository?.drafts?.reject);
    return Boolean(postgresWikiStore?.rejectDraftRecord && workflowRepository?.drafts?.reject);
  }

  function canUseDraftApprovalRepository() {
    if (hasInjectedWorkflowRepository) return Boolean(workflowRepository?.drafts?.readApprovalBundle && workflowRepository?.drafts?.commitApproval);
    return Boolean(
      postgresWikiStore?.readDraftApprovalState
      && postgresWikiStore?.commitApprovedDraftState
      && workflowRepository?.drafts?.readApprovalBundle
      && workflowRepository?.drafts?.commitApproval
    );
  }

  function canUseRegenerationRepository(payload = {}) {
    const canPersistDraft = Boolean(
      postgresWikiStore?.readEntrySourceState
      && postgresWikiStore?.commitRegenerationDraftState
    );
    if (!canPersistDraft || payload.autoApprove === false) return canPersistDraft;
    return canUseDraftApprovalRepository();
  }

  function canUseEntryDeleteRepository() {
    if (hasInjectedWorkflowRepository) return Boolean(workflowRepository?.entries?.delete);
    return Boolean(postgresWikiStore?.deleteEntryRecord && workflowRepository?.entries?.delete);
  }

  function canUseAutoFixDraftRepository() {
    if (hasInjectedWorkflowRepository) return Boolean(workflowRepository?.drafts?.getById && workflowRepository?.drafts?.upsert && workflowRepository?.sources?.getByIds && workflowRepository?.sources?.upsert);
    return Boolean(postgresWikiStore?.readDraftById && postgresWikiStore?.writeDraftRecord && postgresWikiStore?.readSourcesByIds && postgresWikiStore?.writeSourceRecord);
  }

  async function readWorkflowResponseState(fallbackState) {
    if (readClientState) return await readClientState();
    return fallbackState;
  }

  return {
    canUseSourceRefRepository,
    canUseDraftRejectRepository,
    canUseDraftApprovalRepository,
    canUseRegenerationRepository,
    canUseEntryDeleteRepository,
    canUseAutoFixDraftRepository,
    readWorkflowResponseState
  };
}

module.exports = {
  createEntryWorkflowRepositoryCapabilities
};
