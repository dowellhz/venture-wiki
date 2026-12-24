"use strict";

const { createWikiRepository } = require("../../repositories/wiki-repository.js");
const {
  ensureWorkflowCollections,
  upsertById,
  isStaleStateWriteError
} = require("../../entry/entry-workflow-state-utils.js");
const {
  constrainPublishedCompanyRemediation,
  resolveTargetSections
} = require("../../entry/entry-targeted-regeneration-merge.js");
const { withRetry } = require("../../shared/retry.js");

function createEntryRegenerationStateAdapter({
  readState,
  writeState,
  appendAuditEvent = async () => {},
  approveDraftInState,
  appendRegenerationCoverageAudit,
  sanitizePublishedCompanyIntroAfterRegeneration,
  synchronizePublishedCompanyEvidence = () => {},
  companyProfileV2Options = {}
} = {}) {
  async function readRegenerationState() {
    return readState();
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
    await appendAuditEvent("entry.regenerate.full_state_write", {
      actor: payload.actor || "自动更新",
      entryId: originalEntryId,
      draftId: draft.id,
      autoApproved: autoApprove,
      sources: workingSources.length
    }).catch(() => {});
    let writeTargetState = state;
    let replay = null;
    let staleRetryAuditDetail = null;
    const writeWithRetry = withRetry(async () => {
      if (!replay) {
        applyTargetedRemediationPersistenceGuard({
          state: writeTargetState,
          entryId: originalEntryId,
          baseline: previousEntrySnapshot,
          payload,
          companyProfileV2Options
        });
        if (autoApprove) {
          sanitizePublishedCompanyIntroAfterRegeneration(
            writeTargetState,
            approval?.entryId || originalEntryId,
            { integrityOnly: Boolean(payload.remediationPlan?.planId) }
          );
          synchronizeEntryEvidence({
            state: writeTargetState,
            entryId: approval?.entryId || originalEntryId,
            synchronizePublishedCompanyEvidence
          });
        }
      }
      await writeState(writeTargetState);
      return replay
        ? { state: writeTargetState, entryId: replay.entryId || originalEntryId, autoApproved: replay.autoApproved }
        : { state, entryId: approval?.entryId || originalEntryId, autoApproved: Boolean(approval?.ok) };
    }, {
      maxAttempts: 2,
      baseDelayMs: 0,
      shouldRetry: isStaleStateWriteError,
      onRetry: async () => {
        writeTargetState = await readState();
        replay = await replayRegenerationOnLatestState(writeTargetState, {
          payload,
          originalEntryId,
          draft,
          workingSources,
          pipelineItem,
          entrySourceIdsForDraftQueue,
          autoApprove
        });
        staleRetryAuditDetail = {
          actor: payload.actor || "自动更新",
          entryId: originalEntryId,
          draftId: draft.id,
          autoApproved: autoApprove,
          sources: workingSources.length
        };
      }
    });
    const result = await writeWithRetry();
    if (staleRetryAuditDetail) {
      await appendAuditEvent("entry.regenerate.stale_retry", staleRetryAuditDetail);
    }
    return result;
  }

  async function replayRegenerationOnLatestState(latest, {
    payload,
    originalEntryId,
    draft,
    workingSources,
    pipelineItem,
    entrySourceIdsForDraftQueue,
    autoApprove
  }) {
    ensureWorkflowCollections(latest);
    const latestRepo = createWikiRepository(latest);
    const latestEntry = latestRepo.findEntryById(originalEntryId);
    if (!latestEntry) throw new Error("Entry changed during regeneration; cannot merge generated draft.");
    const latestEntrySnapshot = clonePlainObject(latestEntry);

    for (const source of workingSources || []) {
      upsertById(latest.sources, source);
    }
    if (!autoApprove) {
      latestRepo.setEntrySourceIds(latestEntry, Array.from(new Set([
        ...(latestEntry.sourceIds || []),
        ...(entrySourceIdsForDraftQueue || [])
      ])));
      upsertById(latest.drafts, draft, { prepend: true });
      upsertById(latest.pipeline, pipelineItem, { prepend: true });
      return { entryId: originalEntryId, autoApproved: false };
    }

    upsertById(latest.drafts, draft, { prepend: true });
    upsertById(latest.pipeline, pipelineItem, { prepend: true });
    const approvalResult = await approveDraftInState(latest, {
      draftId: draft.id,
      reviewer: payload.actor || "自动更新",
      autoApproved: true,
      bypassQualityGate: payload.bypassQualityGate === true,
      qualityProfile: payload.qualityProfile || draft.qualityProfile || "",
      remediationPlan: payload.remediationPlan || null,
      targetFields: payload.targetFields || []
    }, { persist: false });
    if (!approvalResult.ok) {
      throw new Error(approvalResult.error || "自动更新失败");
    }
    await appendRegenerationCoverageAudit({
      state: latest,
      entryId: approvalResult.entryId || originalEntryId,
      sources: workingSources,
      actor: payload.actor || "自动更新"
    });
    applyTargetedRemediationPersistenceGuard({
      state: latest,
      entryId: approvalResult.entryId || originalEntryId,
      baseline: latestEntrySnapshot,
      payload,
      companyProfileV2Options
    });
    sanitizePublishedCompanyIntroAfterRegeneration(
      latest,
      approvalResult.entryId || originalEntryId,
      { integrityOnly: Boolean(payload.remediationPlan?.planId) }
    );
    synchronizeEntryEvidence({
      state: latest,
      entryId: approvalResult.entryId || originalEntryId,
      synchronizePublishedCompanyEvidence
    });
    return { entryId: approvalResult.entryId || originalEntryId, autoApproved: true };
  }

  return {
    readRegenerationState,
    persistRegenerationState,
    replayRegenerationOnLatestState
  };
}

function synchronizeEntryEvidence({
  state = {},
  entryId = "",
  synchronizePublishedCompanyEvidence = () => {}
} = {}) {
  const repo = createWikiRepository(state);
  const entry = repo.findEntryById(entryId);
  if (!entry) return null;
  return synchronizePublishedCompanyEvidence({
    entry,
    sources: repo.getEntrySources?.(entry) || []
  });
}

function applyTargetedRemediationPersistenceGuard({
  state = {},
  entryId = "",
  baseline = null,
  payload = {},
  companyProfileV2Options = {}
} = {}) {
  const targetSections = resolveTargetSections(payload);
  if (!baseline?.id || !targetSections.length) return null;
  const entry = createWikiRepository(state).findEntryById(entryId);
  if (!entry) return null;
  return constrainPublishedCompanyRemediation({
    baseline,
    entry,
    targetSections,
    companyTaxonomy: state.companyTaxonomy || [],
    companyProfileV2Options
  });
}

function clonePlainObject(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

module.exports = {
  applyTargetedRemediationPersistenceGuard,
  createEntryRegenerationStateAdapter
};
