"use strict";

const { Result } = require("../../shared/result.js");
const { createWikiRepository } = require("../../repositories/wiki-repository.js");
const { candidateLinksEntry } = require("../../radar-company/auto-ingest-suppression.js");
const { localRadarWriteError } = require("../../radar-company/financing-radar-storage-capabilities.js");

function createEntryDeleteStateAdapter({
  readState,
  writeState,
  vectorStore
} = {}) {
  async function deleteEntry(payload = {}) {
    const state = structuredClone(await readState());
    const repo = createWikiRepository(state);
    const entryId = String(payload.entryId || "").trim();
    const entry = repo.findEntryById(entryId);
    if (!entry) return Result.fail("Entry not found", { state });
    if ((state.financingRadar?.candidates || []).some((candidate) => candidateLinksEntry(candidate, entryId))) {
      const error = localRadarWriteError("delete-linked-entry");
      return Result.fail(error, { code: error.code, retryable: false, state });
    }
    const sourceIds = repo.getEntrySourceIds(entry);
    repo.removeEntryById(entryId);
    repo.removeEntryUsageFromSources(entryId);
    const vectorDelete = vectorStore?.deleteBySourceIds
      ? await vectorStore.deleteBySourceIds(sourceIds)
      : { skipped: true };
    await writeState(state);
    return { ok: true, state, entry, sourceIds, vectorDelete, deletedEntryId: entryId };
  }

  return { deleteEntry };
}

module.exports = {
  createEntryDeleteStateAdapter
};
