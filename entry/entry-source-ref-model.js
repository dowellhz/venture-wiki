"use strict";

function removeEntrySourceReference(entry = {}, source = {}, { refKind = "", refIndex = -1, updatedAt = "" } = {}) {
  const nextEntry = clone(entry);
  const nextSource = clone(source);
  const sourceId = String(nextSource.id || "").trim();
  const entryId = String(nextEntry.id || "").trim();

  if (refKind === "url" && Number.isInteger(refIndex) && refIndex >= 0 && Array.isArray(nextSource.publicPages)) {
    nextSource.publicPages.splice(refIndex, 1);
  } else {
    unlinkSource(nextEntry, nextSource, entryId, sourceId);
  }

  if (!citationRefsForSource(nextSource).length) unlinkSource(nextEntry, nextSource, entryId, sourceId);
  if (updatedAt) nextEntry.updatedAt = updatedAt;
  return { entry: nextEntry, source: nextSource };
}

function ignoreEntrySourceWarning(entry = {}, source = {}, { updatedAt = "", reason = "" } = {}) {
  const updated = removeEntrySourceReference(entry, source, { refKind: "source", updatedAt });
  updated.source.ignoredForIngest = true;
  updated.source.ignoredAt = updatedAt;
  updated.source.ignoredReason = reason || "人工忽略来源归属警告";
  updated.source.verified = "已人工忽略归属警告";
  return updated;
}

function unlinkSource(entry, source, entryId, sourceId) {
  entry.sourceIds = uniqueStrings(entry.sourceIds).filter((id) => id !== sourceId);
  source.usedBy = uniqueStrings(source.usedBy).filter((id) => id !== entryId);
}

function citationRefsForSource(source = {}) {
  const refs = [];
  if (source.originalPath || source.path) refs.push({ kind: "file", index: 0 });
  for (const [index, page] of (source.publicPages || []).entries()) {
    if (page?.url || page?.title || page?.rawText || page?.searchSummary || page?.searchSnippet) {
      refs.push({ kind: "url", index });
    }
  }
  return refs;
}

function uniqueStrings(values = []) {
  return Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
}

function clone(value) {
  return value && typeof value === "object" ? structuredClone(value) : value;
}

module.exports = {
  citationRefsForSource,
  ignoreEntrySourceWarning,
  removeEntrySourceReference
};
