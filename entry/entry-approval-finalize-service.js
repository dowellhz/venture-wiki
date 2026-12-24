"use strict";
const { throwIfAborted } = require("../shared/retry.js");

const { recordModelCallWarnings } = require("../shared/model-call-observation.js");
const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { DRAFT_STATES, createDraftStateMachine } = require("./entry-state-machine.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const {
  constrainPublishedCompanyRemediation,
  resolveTargetSections
} = require("./entry-targeted-regeneration-merge.js");
const {
  applyCompanyProfileProjection
} = require("../company/entry-integration-public.js");

function createEntryApprovalFinalizeService({
  postPublishHooks,
  sanitizePublishedCompanyIntroAfterRegeneration,
  synchronizePublishedCompanyEvidence = () => {},
  appendAuditEvent,
  eventBus = null,
  stateWriter = null,
  writeState = null
} = {}) {
  const persistence = stateWriter || (writeState ? { write: writeState } : null);
  const audit = createAuditRecorder(appendAuditEvent);
  async function finalizeApprovedDraft({
    state,
    repo,
    draft,
    normalizedDraft,
    payload = {},
    options = {},
    reviewer,
    approvalLabel,
    entryId,
    title,
    edited,
    approvalDecisions,
    qualityDecision = null,
    targetedRemediationBaseline = null,
    targetedRemediationSource = null,
    companyProfileV2Options = {}
  }) {
    throwIfAborted(options.executionContext?.signal);
    const draftTransition = createDraftStateMachine(draft).transition(DRAFT_STATES.PUBLISHED, { touchUpdatedAt: false });
    if (!draftTransition.ok) return Result.fail(draftTransition.error, { state });
    sanitizePublishedCompanyIntroAfterRegeneration(state, entryId);
    const approvedEntry = repo.findEntryById(entryId);
    const modelCallWarnings = [];
    const postPublishResult = await postPublishHooks.runEntryPostPublishHooks({
      state,
      entry: approvedEntry,
      context: {
        ...options.executionContext,
        modelCallWarnings,
        actor: reviewer,
        draftId: draft.id,
        entryId,
        qualityProfile: payload.qualityProfile || "",
        remediationPlan: payload.remediationPlan || null,
        targetFields: payload.targetFields || [],
        remediationAttempt: payload.remediationAttempt || 0,
        deferCompanyDirectoryClassification: true,
        deferExternalEffects: options.deferPublicationEffectsUntilCommitted === true
      }
    });
    throwIfAborted(options.executionContext?.signal);
    const relatedEntries = postPublishResult.relatedEntries || [];
    const relatedJobs = postPublishResult.relatedJobs || [];
    if (approvedEntry?.type === "公司") {
      Object.assign(approvedEntry, applyCompanyProfileProjection(approvedEntry, {
        generatedAt: approvedEntry.updatedAt || "",
        ...companyProfileV2Options
      }));
    }
    constrainPublishedCompanyRemediation({
      baseline: targetedRemediationBaseline || {},
      entry: approvedEntry || {},
      targetedSource: targetedRemediationSource,
      targetSections: resolveTargetSections(payload),
      companyTaxonomy: state.companyTaxonomy || [],
      companyProfileV2Options
    });
    if (payload.remediationPlan?.planId) {
      sanitizePublishedCompanyIntroAfterRegeneration(state, entryId, { integrityOnly: true });
    }
    synchronizePublishedCompanyEvidence({
      entry: approvedEntry,
      sources: repo.getEntrySources?.(approvedEntry) || []
    });
    if (
      approvedEntry?.type === "公司"
      && options.deferCompanyDirectoryClassificationUntilCommitted !== true
      && typeof postPublishHooks.runCompanyDirectoryClassificationHook === "function"
    ) {
      await postPublishHooks.runCompanyDirectoryClassificationHook({
        state,
        company: approvedEntry,
        context: {
          ...options.executionContext,
          modelCallWarnings,
          actor: reviewer,
          draftId: draft.id,
          entryId,
          qualityProfile: payload.qualityProfile || ""
        }
      });
      throwIfAborted(options.executionContext?.signal);
      Object.assign(approvedEntry, applyCompanyProfileProjection(approvedEntry, {
        generatedAt: approvedEntry.updatedAt || "",
        ...companyProfileV2Options
      }));
    }
    throwIfAborted(options.executionContext?.signal);
    if (modelCallWarnings.length && approvedEntry) recordModelCallWarnings(approvedEntry, structuredClone(modelCallWarnings));
    repo.markSourcesUsedBy(normalizedDraft.sourceIds, entryId, approvalLabel);
    repo.updatePipelineForSourceTitles(normalizedDraft.sourceIds, { status: "已发布", stepsDone: 6 });
    repo.removeDraftById(draft.id);
    if (options.persist !== false) await persistence.write(state);
    const publicationEvent = {
      actor: reviewer,
      draftId: draft.id,
      entryId,
      title,
      edited,
      sourceIds: normalizedDraft.sourceIds,
      autoApproved: Boolean(payload.autoApproved),
      bypassQualityGate: Boolean(payload.bypassQualityGate)
    };
    if (options.audit !== false && options.deferPublicationEffectsUntilCommitted !== true) {
      await emitEntryPublishedEvent({ ...publicationEvent, state, entry: approvedEntry });
    }
    return {
      ok: true,
      entryId,
      entryTitle: title,
      edited,
      sourceIds: normalizedDraft.sourceIds,
      decisions: approvalDecisions,
      qualityDecision,
      relatedEntries,
      relatedJobs,
      ...(options.deferPublicationEffectsUntilCommitted ? {
        publicationEffects: { version: 1, event: publicationEvent, effects: postPublishResult.deferredEffects || [] }
      } : {}),
      state
    };
  }

  async function emitEntryPublishedEvent(payload) {
    if (eventBus?.emit) {
      await eventBus.emit(ENTRY_EVENTS.PUBLISHED, payload);
      return;
    }
    await audit.record("draft.approve", {
      actor: payload.actor,
      draftId: payload.draftId,
      entryId: payload.entryId,
      title: payload.title,
      edited: payload.edited,
      sourceIds: payload.sourceIds,
      autoApproved: payload.autoApproved,
      bypassQualityGate: payload.bypassQualityGate
    });
  }

  return { finalizeApprovedDraft };
}

module.exports = {
  createEntryApprovalFinalizeService
};
