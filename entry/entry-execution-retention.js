"use strict";

function buildLateExecutionArtifacts({ draft, source, sources = [] }, executionLease, stableHash, { reason = "执行所有权已失效，正文单独保留，等待与当前任务产物核对" } = {}) {
  const identity = record => stableHash({ record, jobId: executionLease.jobId, leaseId: executionLease.leaseId });
  const originals = [...new Map([...sources, source].filter(item => item?.id).map(item => [item.id, item])).values()];
  const retainedSources = originals.map(item => ({ ...item, id: `src_late_${identity(item)}`, originalSourceId: item.id }));
  const sourceIds = new Map(retainedSources.map(item => [item.originalSourceId, item.id]));
  const retainedSource = retainedSources.find(item => item.originalSourceId === source?.id) || null;
  const retainedDraft = draft?.id ? {
    ...draft, id: `draft_late_${identity({ draft, sources: retainedSources.map(item => item.id) })}`,
    sourceIds: Array.from(new Set([...(draft.sourceIds || []).map(id => sourceIds.get(id) || id), ...retainedSources.map(item => item.id)])),
    executionRetention: {
      status: "superseded", originalDraftId: draft.id,
      jobId: executionLease.jobId, leaseId: executionLease.leaseId,
      reason
    }
  } : null;
  return { source: retainedSource, sources: retainedSources, draft: retainedDraft };
}

module.exports = { buildLateExecutionArtifacts };
