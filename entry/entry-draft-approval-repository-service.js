"use strict";
const { throwIfAborted } = require("../shared/retry.js");

const {
  buildDraftApprovalStatePatch,
  compactEntryWorkflowResult
} = require("./entry-workflow-state-patch.js");

function createEntryDraftApprovalRepositoryService({
  workflowRepository,
  readWorkflowResponseState,
  appendAuditEvent,
  approveDraftInState,
  runRadarDraftApproval = null,
  refreshCommittedCompanyDirectoryClassification = null,
  now = () => new Date().toISOString()
} = {}) {
  async function approveDraftWithRepository(payload = {}) {
    return runRadarDraftApproval
      ? runRadarDraftApproval(payload.draftId, execution => approveWithExecution(payload, execution))
      : approveWithExecution(payload);
  }

  async function approveWithExecution(payload, execution = {}) {
    throwIfAborted(execution.executionContext?.signal);
    const state = await workflowRepository.drafts.readApprovalBundle(payload.draftId);
    throwIfAborted(execution.executionContext?.signal);
    const classifyCommittedEntry = typeof refreshCommittedCompanyDirectoryClassification === "function";
    const result = await approveDraftInState(state, payload, {
      executionContext: execution.executionContext,
      persist: false,
      audit: false,
      deferPublicationEffectsUntilCommitted: true,
      deferCompanyDirectoryClassificationUntilCommitted: classifyCommittedEntry
    });
    throwIfAborted(execution.executionContext?.signal);
    if (!result.ok) return persistBlockedQualityDecision({ payload, result, state });
    const entry = (state.entries || []).find((item) => item.id === result.entryId);
    if (!entry) {
      const failure = {
        ok: false,
        error: "Approved entry not found"
      };
      return payload.responseMode === "compact"
        ? failure
        : { ...failure, state: await readWorkflowResponseState(state) };
    }
    throwIfAborted(execution.executionContext?.signal);
    const commit = await workflowRepository.drafts.commitApproval({
      draftId: payload.draftId,
      entry,
      relatedEntries: result.relatedEntries || [],
      ...(result.publicationEffects ? { publicationEffects: result.publicationEffects } : {}),
      ...(result.publicationEffects?.event ? {
        publicationEvent: {
          actor: result.publicationEffects.event.actor,
          edited: result.publicationEffects.event.edited,
          sourceIds: result.publicationEffects.event.sourceIds,
          autoApproved: result.publicationEffects.event.autoApproved,
          bypassQualityGate: result.publicationEffects.event.bypassQualityGate,
          versionReason: "草稿批准并发布",
          versionSource: "draft_approval",
          occurredAt: now()
        }
      } : {}),
      ...(result.qualityDecision ? {
        qualityDecision: {
          decision: result.qualityDecision,
          actor: payload.reviewer || (payload.autoApproved ? "自动确认" : "更新人"),
          decidedAt: now()
        }
      } : {}),
      sources: state.sources || [],
      pipeline: state.pipeline || [],
      ...(execution.candidateExecution ? { candidateExecution: execution.candidateExecution }
        : payload.executionLease ? { executionLease: payload.executionLease } : {})
    });
    if (!commit?.ok) {
      const failure = {
        ok: false,
        error: commit?.error || "Draft approval commit failed"
      };
      return payload.responseMode === "compact"
        ? failure
        : { ...failure, state: await readWorkflowResponseState(state) };
    }
    if (commit.duplicate) {
      return { ...commit, repositoryBacked: true, stateRefreshRequired: true,
        statePatch: { version: 1, remove: { drafts: [payload.draftId] } },
        ...(payload.responseMode === "compact" ? {} : { state: await readWorkflowResponseState() }) };
    }
    const committedEntryId = commit.entryId || result.entryId;
    if (commit.publicationVersion?.ok) {
      const visibleEntry = state.entries.find(item => item.id === committedEntryId);
      if (visibleEntry) {
        visibleEntry.currentVersionId = commit.publicationVersion.id;
        visibleEntry.currentVersionNo = commit.publicationVersion.versionNo;
      }
    }
    const reviewer = payload.reviewer || (payload.autoApproved ? "自动确认" : "更新人");
    const directoryClassification = classifyCommittedEntry
      ? await refreshCommittedCompanyDirectoryClassification({
        entryId: committedEntryId,
        actor: reviewer,
        draftId: payload.draftId
      }).catch((error) => ({
        ok: true,
        pending: true,
        retryQueued: false,
        error: error?.message || String(error)
      }))
      : null;
    if (!result.publicationEffects) await appendAuditEvent("draft.approve", {
      actor: reviewer,
      draftId: payload.draftId,
      entryId: committedEntryId,
      title: result.entryTitle,
      edited: Boolean(result.edited),
      sourceIds: result.sourceIds || [],
      autoApproved: Boolean(payload.autoApproved),
      bypassQualityGate: Boolean(payload.bypassQualityGate),
      mergedIntoEntryId: commit.mergedIntoEntryId || "",
      skippedEntryId: commit.skippedEntryId || ""
    });
    const response = {
      ...result,
      entryId: committedEntryId,
      ...(commit.publicationVersion ? { publicationVersion: commit.publicationVersion } : {}),
      ...(commit.qualityDecisionId ? { qualityDecisionId: commit.qualityDecisionId } : {}),
      mergedIntoEntryId: commit.mergedIntoEntryId || "",
      skippedEntryId: commit.skippedEntryId || "",
      directoryClassificationPending: Boolean(directoryClassification?.pending),
      repositoryBacked: true
    };
    if (payload.responseMode === "compact") {
      return compactEntryWorkflowResult(response, buildDraftApprovalStatePatch(state, {
        draftId: payload.draftId,
        entryId: committedEntryId,
        relatedEntries: result.relatedEntries || [],
        sourceIds: result.sourceIds || []
      }));
    }
    return { ...response, state: await readWorkflowResponseState(state) };
  }

  async function persistBlockedQualityDecision({ payload, result, state }) {
    if (!result?.qualityDecision || typeof workflowRepository?.drafts?.commitBlockedQualityDecision !== "function") {
      return result;
    }
    const draft = (state.drafts || []).find((item) => item.id === payload.draftId);
    if (!draft) return result;
    const actor = payload.reviewer || (payload.autoApproved ? "自动确认" : "更新人");
    const commit = await workflowRepository.drafts.commitBlockedQualityDecision({
      draft,
      qualityDecision: {
        decision: result.qualityDecision,
        actor,
        decidedAt: now()
      }
    });
    if (!commit?.ok) {
      return {
        ...result,
        error: commit?.error || result.error || "Blocked quality decision commit failed",
        repositoryBacked: false
      };
    }
    return {
      ...result,
      qualityDecisionId: commit.qualityDecisionId || "",
      repositoryBacked: true,
      ...(payload.responseMode === "compact" ? {} : { state: await readWorkflowResponseState(state) })
    };
  }

  return { approveDraftWithRepository };
}

module.exports = {
  createEntryDraftApprovalRepositoryService
};
