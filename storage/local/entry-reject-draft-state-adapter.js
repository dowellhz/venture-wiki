"use strict";

const { Result } = require("../../shared/result.js");
const { createWikiRepository } = require("../../repositories/wiki-repository.js");
const { DRAFT_STATES, createDraftStateMachine } = require("../../entry/entry-state-machine.js");

function createEntryRejectDraftStateAdapter({
  readState,
  writeState
} = {}) {
  async function rejectDraft(payload = {}) {
    const state = await readState();
    const repo = createWikiRepository(state);
    const draft = repo.findDraftById(payload.draftId);
    if (!draft) return Result.fail("Draft not found", { state });
    const archivedAt = new Date().toISOString();
    draft.archivedAt = archivedAt;
    draft.archiveReason = "manual-review-dismissed";
    const draftTransition = createDraftStateMachine(draft, { now: () => archivedAt, writeStatus: true })
      .transition(DRAFT_STATES.ARCHIVED, { touchUpdatedAt: false });
    if (!draftTransition.ok) return Result.fail(draftTransition.error, { state });
    repo.markSourcesVerified(draft.sourceIds, "草稿已归档");
    repo.updatePipelineForSourceTitles(draft.sourceIds, { status: "已归档", stepsDone: 5 });
    await writeState(state);
    return {
      ok: true,
      state: {
        ...state,
        drafts: (state.drafts || []).filter((item) => item?.id !== draft.id)
      },
      draft
    };
  }

  return { rejectDraft };
}

module.exports = {
  createEntryRejectDraftStateAdapter
};
