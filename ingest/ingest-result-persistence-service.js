const { restorePublicationCheckpoint, savePublicationCheckpoint } = require("./ingest-publication-checkpoint.js");
const { cloneRecord, isStaleStateWriteError, upsertById } = require("./ingest-utils.js");

function createIngestResultPersistenceService({
  ingestStateRepository,
  approveGeneratedDraft,
  refreshCommittedCompanyDirectoryClassification = null,
  enforceApprovedIngestEntries = null,
  enqueueAutoLintJob = null,
  audit
}) {
  async function persistIngestResultsWithStaleRetry({
    state,
    ingestResults,
    context = {},
    options = {},
    forceApprove = false,
    includeResponseState = true,
    auditType,
    auditDetail = {}
  }) {
    const publicationResume = context.ingestPublicationIdentity ? restorePublicationCheckpoint(context) : null;
    if (publicationResume) {
      state = publicationResume.state;
      ingestResults = publicationResume.ingestResults;
    } else {
      await enforcePublishedContentInvariants(state, ingestResults, auditDetail);
    }
    if (canPersistIngestResultsWithRepository(ingestResults, { forceApprove })) {
      if (!publicationResume) await savePublicationCheckpoint(context, state, ingestResults);
      await commitIngestResultsWithRepository(state, ingestResults, options);
      await enqueueAutoLintJobsForResults(ingestResults);
      return {
        state: includeResponseState
          ? await ingestStateRepository.readResponseState(state)
          : null,
        ingestResults
      };
    }
    try {
      await ingestStateRepository.saveState(state, {
        ...auditDetail,
        forceApprove: Boolean(forceApprove),
        results: ingestResults.length
      });
      await enqueueAutoLintJobsForResults(ingestResults);
      return { state: includeResponseState ? state : null, ingestResults };
    } catch (error) {
      if (!isStaleStateWriteError(error)) throw error;
      const latestState = await ingestStateRepository.reloadState(auditDetail);
      const replayedResults = [];
      for (const result of ingestResults) {
        replayedResults.push(await replayIngestResultOnLatestState(latestState, result, options, { forceApprove, context }));
      }
      await enforcePublishedContentInvariants(latestState, replayedResults, auditDetail);
      await ingestStateRepository.saveState(latestState, {
        ...auditDetail,
        staleRetry: true,
        results: replayedResults.length
      });
      await enqueueAutoLintJobsForResults(replayedResults);
      await audit.record(auditType, {
        ...auditDetail,
        replayedSources: replayedResults.map((item) => item?.source?.id).filter(Boolean),
        replayedDrafts: replayedResults.map((item) => item?.draft?.id).filter(Boolean)
      });
      return {
        state: includeResponseState ? latestState : null,
        ingestResults: replayedResults
      };
    }
  }

  async function enforcePublishedContentInvariants(state, ingestResults, auditDetail = {}) {
    if (typeof enforceApprovedIngestEntries !== "function") return [];
    const changes = enforceApprovedIngestEntries(state, ingestResults) || [];
    if (!changes.length) return changes;
    await audit.record("entry.publish_content_invariant", {
      ...auditDetail,
      changes
    }).catch(() => {});
    return changes;
  }

  async function enqueueAutoLintJobsForResults(ingestResults = []) {
    if (typeof enqueueAutoLintJob !== "function") return [];
    const queued = [];
    for (const result of Array.isArray(ingestResults) ? ingestResults : []) {
      if (result?.autoApproval?.duplicate) continue;
      const lint = result?.autoApproval?.lint;
      if (!lint?.async || !lint?.pending || !lint?.jobId) continue;
      try {
        const enqueued = await enqueueAutoLintJob(lint);
        result.autoApproval.lint = { ...lint, ...enqueued, payload: undefined, pending: false };
        queued.push(result.autoApproval.lint);
      } catch (error) {
        result.autoApproval.lint = {
          ...lint,
          ok: false,
          pending: false,
          error: error?.message || String(error)
        };
      }
    }
    return queued;
  }

  function canPersistIngestResultsWithRepository(ingestResults = [], { forceApprove = false } = {}) {
    if (ingestStateRepository?.mode !== "repository" || !ingestStateRepository?.commitResults) return false;
    const requiresApprovalCommit = Boolean(forceApprove)
      || (Array.isArray(ingestResults) ? ingestResults : []).some((result) => result?.autoApproval?.ok);
    return !requiresApprovalCommit || Boolean(ingestStateRepository?.commitApproval);
  }

  async function commitIngestResultsWithRepository(state, ingestResults = [], options = {}) {
    if (options.executionLease) {
      await retainGeneratedResults(ingestResults, options, state);
    }
    const pendingResults = [];
    for (const result of Array.isArray(ingestResults) ? ingestResults : []) {
      if (!result?.autoApproval?.ok) {
        pendingResults.push(result);
        continue;
      }
      await commitApprovedIngestResult(state, result, options);
    }
    if (!pendingResults.length || options.executionLease) return;
    const commit = await ingestStateRepository.commitResults(pendingResults, { executionLease: options.executionLease });
    if (!commit?.ok) throw new Error(commit?.error || "Repository ingest commit failed");
  }

  async function retainGeneratedResults(results, options = {}, state = {}) {
    if (ingestStateRepository?.mode !== "repository") return null;
    const publicationInputs = Object.fromEntries((Array.isArray(results) ? results : []).filter(result => result?.autoApproval?.ok && result?.autoApproval?.publicationEffects && result?.draft?.id
      && state.entries?.some(entry => entry.id === result.autoApproval.entryId))
      .map(result => [result.draft.id, buildApprovedIngestInput(state, result, options)]));
    const retained = await ingestStateRepository.commitResults(results, { executionLease: options.executionLease, publicationInputs });
    if (!retained?.ok) {
      const error = new Error(retained?.error || "保存执行产物失败");
      error.code = retained?.code;
      error.retainedDraftId = retained?.retainedDraftId;
      throw error;
    }
    return retained;
  }

  function buildApprovedIngestInput(state, result, options) {
    const approval = result.autoApproval || {};
    const entry = (state.entries || []).find((item) => item?.id === approval.entryId);
    if (!entry) throw new Error(`Approved ingest entry not found: ${approval.entryId || result.draft?.id || "unknown"}`);
    const sourceIds = new Set(result.draft?.sourceIds || entry.sourceIds || []);
    if (result.source?.id) sourceIds.add(result.source.id);
    const sources = (state.sources || []).filter((source) => sourceIds.has(source?.id));
    return {
      draftId: result.draft?.id || "",
      entry,
      relatedEntries: approval.relatedEntries || [],
      ...(approval.publicationEffects ? { publicationEffects: approval.publicationEffects } : {}),
      sources,
      pipeline: result.pipelineItem ? [result.pipelineItem] : [],
      ...(options.executionLease ? { executionLease: options.executionLease } : {})
    };
  }

  async function commitApprovedIngestResult(state, result, options = {}) {
    const approval = result.autoApproval || {};
    const commit = await ingestStateRepository.commitApproval(buildApprovedIngestInput(state, result, options));
    if (!commit?.ok) {
      const error = new Error(commit?.error || "Repository ingest approval commit failed");
      error.code = commit?.code;
      throw error;
    }
    if (commit.duplicate) {
      result.autoApproval = { ...approval, ...commit, repositoryBacked: true };
      return;
    }
    const committedEntryId = commit.entryId || approval.entryId;
    const directoryClassification = typeof refreshCommittedCompanyDirectoryClassification === "function"
      ? await refreshCommittedCompanyDirectoryClassification({
        entryId: committedEntryId,
        actor: options.reviewer || options.uploader || options.actor || "自动确认",
        draftId: result.draft?.id || ""
      }).catch((error) => ({
        ok: true,
        pending: true,
        retryQueued: false,
        error: error?.message || String(error)
      }))
      : null;
    result.autoApproval = {
      ...approval,
      entryId: committedEntryId,
      ...(commit.publicationVersion ? { publicationVersion: commit.publicationVersion } : {}),
      mergedIntoEntryId: commit.mergedIntoEntryId || approval.mergedIntoEntryId || "",
      skippedEntryId: commit.skippedEntryId || approval.skippedEntryId || "",
      directoryClassificationPending: Boolean(directoryClassification?.pending),
      repositoryBacked: true
    };
  }

  async function replayIngestResultOnLatestState(state, result, options = {}, { forceApprove = false, context = {} } = {}) {
    if (!result || result.skipped || result.duplicateSource) return result;
    const source = cloneRecord(result.source);
    const draft = cloneRecord(result.draft);
    const pipelineItem = cloneRecord(result.pipelineItem);
    if (source) upsertById(state.sources, source, { prepend: true });
    if (pipelineItem) upsertById(state.pipeline, pipelineItem, { prepend: true });
    if (draft) upsertById(state.drafts, draft, { prepend: true });
    const shouldApprove = Boolean(forceApprove || result.autoApproval?.ok);
    const autoApproval = shouldApprove && draft
      ? await approveGeneratedDraft(state, draft, options, context)
      : result.autoApproval || null;
    return { ...result, source, draft, pipelineItem, autoApproval };
  }

  return {
    retainGeneratedResults,
    persistIngestResultsWithStaleRetry,
    canPersistIngestResultsWithRepository,
    commitIngestResultsWithRepository,
    enqueueAutoLintJobsForResults,
    replayIngestResultOnLatestState
  };
}

module.exports = { createIngestResultPersistenceService };
