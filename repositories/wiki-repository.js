const { generateCompanyAliases, normalizeCompanyAliases, normalizeCompanyLookupName } = require("../shared-company/company-alias-utils.js");
const { companyNamesExactOrSafeNested } = require("../company/model/company-name-match-utils.js");

function createWikiRepository(state) {
  function findDraftById(id) {
    return state.drafts.find((item) => item.id === id);
  }

  function firstDraft() {
    return state.drafts[0];
  }

  function draftCount() {
    return Number.isFinite(state.draftCount) ? state.draftCount : state.drafts.length;
  }

  function findEntryById(id) {
    return state.entries.find((item) => item.id === id);
  }

  function findEntryByTitleAndType(title, type) {
    return state.entries.find((entry) => entry.title === title && entry.type === type);
  }

  function findCompanyEntryByNameOrAlias(record = {}) {
    const candidateNames = buildCompanyNames(record);
    if (!candidateNames.length) return null;
    return state.entries.find((entry) => {
      if (entry.type !== "公司" || entry.status !== "已发布") return false;
      const entryNames = buildCompanyNames(entry);
      return candidateNames.some((name) => entryNames.some((entryName) => companyNamesExactOrSafeNested(name, entryName)));
    }) || null;
  }

  function buildCompanyNames(record = {}) {
    const values = [
      record.title,
      ...(normalizeCompanyAliases(record.companyAliases || "")),
      ...(generateCompanyAliases(record) || [])
    ];
    return Array.from(new Set(values.map((value) => String(value || "").trim()).filter(Boolean)));
  }

  function findSourceById(id) {
    return state.sources.find((source) => source.id === id);
  }

  function findSourcesByIds(sourceIds) {
    return normalizeSourceIds(sourceIds).map(findSourceById).filter(Boolean);
  }

  function getEntrySourceIds(entry) {
    return normalizeSourceIds(entry?.sourceIds || []);
  }

  function getEntrySources(entry) {
    return findSourcesByIds(getEntrySourceIds(entry));
  }

  function setEntrySourceIds(entry, sourceIds) {
    if (!entry) return [];
    const ids = normalizeSourceIds(sourceIds);
    entry.sourceIds = ids;
    return ids;
  }

  function addEntrySourceIds(entry, sourceIds) {
    return setEntrySourceIds(entry, [...getEntrySourceIds(entry), ...normalizeSourceIds(sourceIds)]);
  }

  function removeEntrySourceId(entry, sourceId) {
    const id = String(sourceId || "").trim();
    if (!id) return getEntrySourceIds(entry);
    return setEntrySourceIds(entry, getEntrySourceIds(entry).filter((item) => item !== id));
  }

  function addEntry(entry) {
    state.entries.unshift(entry);
    return entry;
  }

  function addDraft(draft) {
    state.drafts.unshift(draft);
    return draft;
  }

  function addSource(source) {
    state.sources.unshift(source);
    return source;
  }

  function addPipelineItem(item) {
    state.pipeline.unshift(item);
    return item;
  }

  function removeDraftById(id) {
    const draft = findDraftById(id);
    state.drafts = state.drafts.filter((item) => item.id !== id);
    return draft;
  }

  function removeEntryById(id) {
    const entry = findEntryById(id);
    state.entries = state.entries.filter((item) => item.id !== id);
    return entry;
  }

  function markSourcesVerified(sourceIds, verified) {
    const ids = new Set(sourceIds || []);
    state.sources.forEach((source) => {
      if (ids.has(source.id)) source.verified = verified;
    });
  }

  function markSourcesUsedBy(sourceIds, entryId, verified = "") {
    const ids = new Set(sourceIds || []);
    state.sources.forEach((source) => {
      if (!ids.has(source.id)) return;
      if (verified) source.verified = verified;
      source.usedBy = Array.from(new Set([...(source.usedBy || []), entryId]));
    });
  }

  function removeEntryUsageFromSources(entryId) {
    state.sources.forEach((source) => {
      source.usedBy = (source.usedBy || []).filter((id) => id !== entryId);
    });
  }

  function updatePipelineForSourceTitles(sourceIds, patch) {
    const titles = new Set(findSourcesByIds(sourceIds).map((source) => source.title));
    state.pipeline.forEach((pipe) => {
      if (titles.has(pipe.title)) Object.assign(pipe, patch);
    });
  }

  return {
    state,
    firstDraft,
    draftCount,
    findDraftById,
    findEntryById,
    findEntryByTitleAndType,
    findCompanyEntryByNameOrAlias,
    findSourceById,
    findSourcesByIds,
    getEntrySourceIds,
    getEntrySources,
    setEntrySourceIds,
    addEntrySourceIds,
    removeEntrySourceId,
    addEntry,
    addDraft,
    addSource,
    addPipelineItem,
    removeDraftById,
    removeEntryById,
    markSourcesVerified,
    markSourcesUsedBy,
    removeEntryUsageFromSources,
    updatePipelineForSourceTitles
  };
}

function isSafeNestedCompanyName(left, right) {
  return companyNamesExactOrSafeNested(left, right)
    && normalizeCompanyLookupName(left) !== normalizeCompanyLookupName(right);
}

function normalizeSourceIds(sourceIds) {
  return Array.from(new Set((sourceIds || [])
    .map((item) => {
      if (!item) return "";
      if (typeof item === "object") return String(item.id || item.sourceId || "").trim();
      return String(item).trim();
    })
    .filter(Boolean)));
}

module.exports = { createWikiRepository, normalizeSourceIds, isSafeNestedCompanyName };
