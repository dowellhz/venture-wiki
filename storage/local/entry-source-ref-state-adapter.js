"use strict";

const { Result } = require("../../shared/result.js");
const { createWikiRepository } = require("../../repositories/wiki-repository.js");

function createEntrySourceRefStateAdapter({
  readState,
  writeState,
  now,
  vectorStore
} = {}) {
  async function removeEntrySourceRef(payload = {}) {
    const state = await readState();
    const repo = createWikiRepository(state);
    const entryId = String(payload.entryId || "").trim();
    const sourceId = String(payload.sourceId || "").trim();
    const entry = repo.findEntryById(entryId);
    const source = repo.findSourceById(sourceId);
    if (!entry || !source) return Result.fail("Entry or source not found", { state });

    const refKind = String(payload.refKind || "");
    const refIndex = Number(payload.refIndex);
    if (refKind === "url" && Number.isInteger(refIndex) && refIndex >= 0 && Array.isArray(source.publicPages)) {
      source.publicPages.splice(refIndex, 1);
    } else {
      repo.removeEntrySourceId(entry, sourceId);
      source.usedBy = (source.usedBy || []).filter((id) => id !== entryId);
    }

    if (!citationRefsForSource(source).length) {
      repo.removeEntrySourceId(entry, sourceId);
      source.usedBy = (source.usedBy || []).filter((id) => id !== entryId);
    }
    entry.updatedAt = now();
    const sourceStillLinked = state.entries.some((item) => repo.getEntrySourceIds(item).includes(sourceId));
    const vectorDelete = !sourceStillLinked && vectorStore?.deleteBySourceIds
      ? await vectorStore.deleteBySourceIds([sourceId])
      : { skipped: true, reason: sourceStillLinked ? "source-still-linked" : "postgres-disabled" };
    await writeState(state);
    return { ok: true, state, vectorDelete };
  }

  async function ignoreEntrySourceWarning(payload = {}) {
    const state = await readState();
    const repo = createWikiRepository(state);
    const entryId = String(payload.entryId || "").trim();
    const sourceId = String(payload.sourceId || "").trim();
    const entry = repo.findEntryById(entryId);
    const source = repo.findSourceById(sourceId);
    if (!entry || !source) return Result.fail("Entry or source not found", { state });

    repo.removeEntrySourceId(entry, sourceId);
    source.usedBy = (source.usedBy || []).filter((id) => id !== entryId);
    source.ignoredForIngest = true;
    source.ignoredAt = now();
    source.ignoredReason = payload.reason || "人工忽略来源归属警告";
    source.verified = "已人工忽略归属警告";
    entry.updatedAt = now();

    await writeState(state);
    return { ok: true, state };
  }

  return {
    removeEntrySourceRef,
    ignoreEntrySourceWarning
  };
}

function citationRefsForSource(source) {
  const refs = [];
  if (source.originalPath || source.path) refs.push({ kind: "file", index: 0 });
  for (const [index, page] of (source.publicPages || []).entries()) {
    if (page?.url || page?.title || page?.rawText || page?.searchSummary || page?.searchSnippet) refs.push({ kind: "url", index });
  }
  return refs;
}

module.exports = {
  createEntrySourceRefStateAdapter
};
