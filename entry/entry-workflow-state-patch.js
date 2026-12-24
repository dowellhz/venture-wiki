"use strict";

const PATCHABLE_COLLECTIONS = Object.freeze(["entries", "drafts", "sources", "pipeline"]);

function buildEntryWorkflowStatePatch({ upsert = {}, remove = {} } = {}) {
  const normalizedUpsert = normalizeCollections(upsert);
  const normalizedRemove = normalizeRemove(remove);
  return {
    version: 1,
    ...(Object.keys(normalizedUpsert).length ? { upsert: normalizedUpsert } : {}),
    ...(Object.keys(normalizedRemove).length ? { remove: normalizedRemove } : {})
  };
}

function buildDraftAutoFixStatePatch(draft = {}, sources = []) {
  const sourceIds = new Set(Array.isArray(draft?.sourceIds) ? draft.sourceIds : []);
  return buildEntryWorkflowStatePatch({
    upsert: {
      drafts: draft?.id ? [draft] : [],
      sources: sourceIds.size
        ? sources.filter((source) => sourceIds.has(source?.id))
        : []
    }
  });
}

function buildDraftApprovalStatePatch(state = {}, options = {}) {
  const {
    draftId = "",
    entryId = "",
    entryTitle = "",
    entryType = "",
    relatedEntries = [],
    sourceIds = []
  } = typeof options === "string" ? { draftId: options } : options;
  const entryIds = new Set([
    entryId,
    ...relatedEntries.map((entry) => entry?.id)
  ].map(normalizeId).filter(Boolean));
  const selectedEntries = (state.entries || []).filter((entry) => (
    entryIds.has(normalizeId(entry?.id))
    || (!entryIds.size
      && entryTitle
      && String(entry?.title || "").trim() === String(entryTitle).trim()
      && (!entryType || entry?.type === entryType))
  ));
  const selectedEntryIds = new Set(selectedEntries.map((entry) => normalizeId(entry?.id)));
  const missingRelatedEntries = relatedEntries.filter((entry) => {
    const id = normalizeId(entry?.id);
    return id && !selectedEntryIds.has(id);
  });
  const selectedSourceIds = new Set(sourceIds.map(normalizeId).filter(Boolean));
  const selectedSources = (state.sources || []).filter((source) => selectedSourceIds.has(normalizeId(source?.id)));
  const sourceTitles = new Set(selectedSources.map((source) => String(source?.title || "").trim()).filter(Boolean));
  return buildEntryWorkflowStatePatch({
    upsert: {
      entries: [...selectedEntries, ...missingRelatedEntries],
      sources: selectedSources,
      pipeline: (state.pipeline || []).filter((item) => sourceTitles.has(String(item?.title || "").trim()))
    },
    remove: { drafts: [draftId] }
  });
}

function compactEntryWorkflowResult(result = {}, statePatch = null) {
  if (!result || typeof result !== "object") return result;
  const { state: _state, ...compact } = result;
  return statePatch ? { ...compact, statePatch } : compact;
}

function normalizeCollections(value = {}) {
  const normalized = {};
  for (const key of PATCHABLE_COLLECTIONS) {
    const items = Array.isArray(value[key]) ? value[key].filter((item) => item && typeof item === "object") : [];
    if (items.length) normalized[key] = items;
  }
  return normalized;
}

function normalizeRemove(value = {}) {
  const normalized = {};
  for (const key of PATCHABLE_COLLECTIONS) {
    const ids = Array.isArray(value[key])
      ? Array.from(new Set(value[key].map((item) => String(item || "").trim()).filter(Boolean)))
      : [];
    if (ids.length) normalized[key] = ids;
  }
  return normalized;
}

function normalizeId(value) {
  return String(value || "").trim();
}

module.exports = {
  buildDraftApprovalStatePatch,
  buildDraftAutoFixStatePatch,
  buildEntryWorkflowStatePatch,
  compactEntryWorkflowResult
};
