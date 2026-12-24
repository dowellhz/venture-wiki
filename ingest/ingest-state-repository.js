"use strict";

function createIngestStateRepository({
  wikiRepositoryV2,
  readResponseState = async () => ({ entries: [], drafts: [], sources: [], pipeline: [] })
} = {}) {
  async function loadContext({
    companyName = "",
    entryName = "",
    entryType = "公司",
    sourceFingerprints = []
  } = {}) {
    return wikiRepositoryV2.ingest.readContext({
      companyName,
      entryName,
      entryType,
      sourceFingerprints
    });
  }

  async function prepareApprovalState(state, draft) {
    const approvalContext = await wikiRepositoryV2.drafts.readApprovalContext(draft);
    mergeRecords(state.entries, approvalContext.entries);
    mergeRecords(state.sources, approvalContext.sources);
    mergeRecords(state.pipeline, approvalContext.pipeline);
    if (!Array.isArray(state.companyTaxonomy) && Array.isArray(approvalContext.companyTaxonomy)) {
      state.companyTaxonomy = approvalContext.companyTaxonomy;
    }
    return state;
  }

  async function refreshContext(state, query = {}) {
    const context = await loadContext(query);
    mergeRecords(state.entries, context.entries);
    mergeRecords(state.sources, context.sources);
    if (Number.isFinite(context.draftCount)) state.draftCount = context.draftCount;
    return state;
  }

  async function commitResults(results, options = {}) {
    return wikiRepositoryV2.ingest.commitResults(results, options);
  }

  async function commitApproval(payload) {
    return wikiRepositoryV2.drafts.commitApproval(payload);
  }

  return {
    mode: "repository",
    loadContext,
    prepareApprovalState,
    refreshContext,
    commitApproval,
    commitResults,
    readResponseState
  };
}

function mergeRecords(target = [], incoming = []) {
  const knownIds = new Set((target || []).map((item) => item?.id).filter(Boolean));
  for (const record of Array.isArray(incoming) ? incoming : []) {
    if (!record?.id || knownIds.has(record.id)) continue;
    target.push(record);
    knownIds.add(record.id);
  }
  return target;
}

module.exports = {
  createIngestStateRepository,
  mergeRecords
};
