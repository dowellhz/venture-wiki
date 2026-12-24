"use strict";

const SOURCE_LINK_CODES = Object.freeze({
  ENTRY_SOURCE_IDS_INVALID: "source_link.entry_source_ids_invalid",
  ENTRY_SOURCE_MISSING: "source_link.entry_source_missing",
  SOURCE_USED_BY_INVALID: "source_link.source_used_by_invalid",
  SOURCE_USED_BY_POLLUTED: "source_link.source_used_by_polluted",
  REVERSE_LINK_MISSING: "source_link.reverse_link_missing",
  ENTRY_LINK_MISSING: "source_link.entry_link_missing"
});

const SEVERITY = Object.freeze({
  INFO: "info",
  REPAIRABLE: "repairable",
  BLOCKING: "blocking"
});

function normalizeSourceLinkBundle(bundle = {}) {
  const entry = bundle.entry || null;
  if (!entry?.id) {
    return { value: null, entryPatch: {}, sourcePatches: [], repairs: [], issues: [issue(SOURCE_LINK_CODES.ENTRY_SOURCE_MISSING, "blocking", "entry", "Entry record was not found.")] };
  }
  const sourceRows = Array.isArray(bundle.sources) ? bundle.sources : [];
  const sourceById = new Map(sourceRows.map((source) => [String(source.id || "").trim(), source]).filter(([id]) => id));
  const originalEntrySourceIds = entry.sourceIds;
  const entrySourceIds = normalizeStringArray(originalEntrySourceIds);
  const reverseSourceIds = normalizeStringArray(bundle.reverseSourceIds || sourceRows
    .filter((source) => normalizeUsedByIds(source.usedBy).includes(entry.id))
    .map((source) => source.id));
  const nextEntrySourceIds = uniqueStrings([...entrySourceIds, ...reverseSourceIds]);
  const entryPatch = {};
  const sourcePatches = [];
  const repairs = [];
  const issues = [];

  if (!Array.isArray(originalEntrySourceIds)) {
    entryPatch.sourceIds = nextEntrySourceIds;
    repairs.push(repair(SOURCE_LINK_CODES.ENTRY_SOURCE_IDS_INVALID, "sourceIds", originalEntrySourceIds, nextEntrySourceIds, "wiki_entries.data.sourceIds"));
  } else if (!arraysEqual(originalEntrySourceIds.map(String).filter(Boolean), nextEntrySourceIds)) {
    entryPatch.sourceIds = nextEntrySourceIds;
    repairs.push(repair(SOURCE_LINK_CODES.ENTRY_LINK_MISSING, "sourceIds", originalEntrySourceIds, nextEntrySourceIds, "wiki_sources_core.data.usedBy"));
  }

  for (const sourceId of entrySourceIds) {
    if (!sourceById.has(sourceId)) {
      issues.push(issue(SOURCE_LINK_CODES.ENTRY_SOURCE_MISSING, "blocking", "sourceIds", `Entry sourceIds references missing source: ${sourceId}`, "wiki_entries.data.sourceIds"));
    }
  }

  for (const source of sourceRows) {
    const sourceId = String(source.id || "").trim();
    if (!sourceId) continue;
    const usedBy = normalizeUsedByIds(source.usedBy);
    const nextUsedBy = usedBy.includes(entry.id) ? usedBy : [...usedBy, entry.id];
    if (!Array.isArray(source.usedBy)) {
      sourcePatches.push({ sourceId, patch: { usedBy: nextUsedBy } });
      repairs.push(repair(SOURCE_LINK_CODES.SOURCE_USED_BY_INVALID, `sources.${sourceId}.usedBy`, source.usedBy, nextUsedBy, "wiki_sources_core.data.usedBy"));
    } else if (!arraysEqual(source.usedBy, usedBy)) {
      sourcePatches.push({ sourceId, patch: { usedBy: nextUsedBy } });
      repairs.push(repair(SOURCE_LINK_CODES.SOURCE_USED_BY_POLLUTED, `sources.${sourceId}.usedBy`, source.usedBy, nextUsedBy, "wiki_sources_core.data.usedBy"));
    } else if (nextEntrySourceIds.includes(sourceId) && !usedBy.includes(entry.id)) {
      sourcePatches.push({ sourceId, patch: { usedBy: nextUsedBy } });
      repairs.push(repair(SOURCE_LINK_CODES.REVERSE_LINK_MISSING, `sources.${sourceId}.usedBy`, source.usedBy, nextUsedBy, "wiki_entries.data.sourceIds"));
    }
  }

  return {
    value: { ...entry, sourceIds: nextEntrySourceIds },
    entryPatch,
    sourcePatches,
    repairs,
    issues
  };
}

function normalizeStringArray(value) {
  const items = Array.isArray(value) ? value : (value ? [value] : []);
  return uniqueStrings(items);
}

function normalizeUsedByIds(value) {
  const items = Array.isArray(value) ? value : (value ? [value] : []);
  return Array.from(new Set(items
    .filter((item) => typeof item === "string")
    .map((item) => item.trim())
    .filter(isValidReferenceId)));
}

function isValidReferenceId(value) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(String(value || ""));
}

function uniqueStrings(values = []) {
  return Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
}

function arraysEqual(left = [], right = []) {
  return left.length === right.length && left.every((item, index) => item === right[index]);
}

function repair(code, path, before, after, source = "") {
  return { code, severity: SEVERITY.REPAIRABLE, path, before, after, source, message: code };
}

function issue(code, severity, path, message, source = "") {
  return { code, severity, path, message, source };
}

module.exports = {
  SOURCE_LINK_CODES,
  normalizeSourceLinkBundle,
  normalizeUsedByIds,
  normalizeStringArray
};
