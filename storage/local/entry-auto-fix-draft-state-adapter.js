"use strict";

const { Result } = require("../../shared/result.js");
const { createWikiRepository } = require("../../repositories/wiki-repository.js");

function createEntryAutoFixDraftStateAdapter({
  readState,
  writeState
} = {}) {
  async function autoFixDraft(payload = {}, { applyAutoFixDraftRecords } = {}) {
    const state = await readState();
    const repo = createWikiRepository(state);
    const draft = repo.findDraftById(payload.draftId);
    if (!draft) return Result.fail("Draft not found", { state });
    const sources = repo.findSourcesByIds(draft.sourceIds || []);
    const result = applyAutoFixDraftRecords(draft, sources, payload);
    if (result.changed) await writeState(state);
    return {
      ok: true,
      changed: result.changed,
      fixed: result.fixed,
      draftId: draft.id,
      quality: draft.quality,
      state,
      draft
    };
  }

  return { autoFixDraft };
}

module.exports = {
  createEntryAutoFixDraftStateAdapter
};
