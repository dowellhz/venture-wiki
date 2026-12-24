"use strict";

const { Result } = require("../shared/result.js");
const { EntryCommandExecutor } = require("./commands/entry-command.js");
const { RejectDraftCommand } = require("./commands/entry-action-commands.js");

function createEntryRejectDraftActionService({
  canUseDraftRejectRepository,
  now = () => new Date().toISOString(),
  appendAuditEvent,
  workflowRepository,
  readWorkflowResponseState,
  legacyStateAdapter = null
} = {}) {
  const commandExecutor = new EntryCommandExecutor({ appendAuditEvent });

  async function rejectDraft(payload) {
    return commandExecutor.execute(new RejectDraftCommand(payload, {
      rejectDraft: rejectDraftOperation
    }));
  }

  async function rejectDraftOperation(payload) {
    if (canUseDraftRejectRepository()) return rejectDraftWithRepository(payload);
    if (!legacyStateAdapter?.rejectDraft) {
      return Result.fail("Draft reject repository unavailable", { state: await readWorkflowResponseState({ entries: [], drafts: [], sources: [], pipeline: [] }) });
    }
    const result = await legacyStateAdapter.rejectDraft(payload);
    if (!result?.ok) return result;
    await appendRejectDraftAudit(payload, result.draft || {});
    return result;
  }

  async function rejectDraftWithRepository(payload) {
    const requestedAt = now();
    const result = await workflowRepository.drafts.reject({
      draftId: payload.draftId,
      expectedDraftRevision: payload.expectedDraftRevision,
      sourceVerified: "草稿已归档",
      pipelinePatch: { status: "已归档", stepsDone: 5 },
      archivedAt: requestedAt,
      archiveReason: "manual-review-dismissed"
    });
    if (!result?.ok) return Result.fail(result?.error || "Draft not found", {
      ...result,
      state: await readWorkflowResponseState({ entries: [], drafts: [], sources: [], pipeline: [] })
    });
    const draft = result.draft;
    if (!result.skipped) await appendRejectDraftAudit(payload, draft);
    return { ok: true, state: await readWorkflowResponseState({
      entries: [],
      drafts: [],
      sources: result.sources || [],
      pipeline: result.pipelineItems || []
    }) };
  }

  async function appendRejectDraftAudit(payload, draft) {
    await appendAuditEvent("draft.archive", {
      actor: payload.reviewer || "更新人",
      draftId: draft.id,
      title: draft.title,
      sourceIds: draft.sourceIds,
      archiveReason: draft.archiveReason || "manual-review-dismissed"
    });
  }

  return { rejectDraft };
}

module.exports = {
  createEntryRejectDraftActionService
};
