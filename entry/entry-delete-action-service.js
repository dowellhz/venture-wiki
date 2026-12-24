"use strict";

const { Result } = require("../shared/result.js");
const { normalizeSourceIds } = require("../repositories/wiki-repository.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { EntryCommandExecutor } = require("./commands/entry-command.js");
const { DeleteEntryCommand } = require("./commands/entry-action-commands.js");
const { buildSourceVectorCleanupJob } = require("./source-vector-cleanup-job.js");
const {
  wantsCompactEntryMutationResponse
} = require("../shared/entry-mutation-response.js");

function createEntryDeleteActionService({
  canUseEntryDeleteRepository,
  now,
  vectorStore,
  appendAuditEvent,
  workflowRepository,
  readWorkflowResponseState,
  eventBus = null,
  legacyStateAdapter = null
} = {}) {
  const commandExecutor = new EntryCommandExecutor({ appendAuditEvent });

  async function deleteEntry(payload) {
    return commandExecutor.execute(new DeleteEntryCommand(payload, {
      deleteEntry: deleteEntryOperation
    }));
  }

  async function deleteEntryOperation(payload) {
    if (canUseEntryDeleteRepository()) return deleteEntryWithRepository(payload);
    const entryId = String(payload.entryId || "").trim();
    if (!legacyStateAdapter?.deleteEntry) {
      return Result.fail("Entry delete repository unavailable", { state: await readWorkflowResponseState({ entries: [], sources: [] }) });
    }
    const result = await legacyStateAdapter.deleteEntry(payload);
    if (!result?.ok) {
      return wantsCompactEntryMutationResponse(payload)
        ? Result.fail(result?.error || "Entry not found", { code: result?.code, retryable: result?.retryable })
        : result;
    }
    await appendEntryDeleteAudit({
      payload,
      entry: result.entry || {},
      entryId,
      sourceIds: normalizeSourceIds(result.sourceIds || []),
      vectorDelete: result.vectorDelete
    });
    return wantsCompactEntryMutationResponse(payload)
      ? Result.ok({ deletedEntryId: entryId })
      : result;
  }

  async function deleteEntryWithRepository(payload = {}) {
    const entryId = String(payload.entryId || "").trim();
    const requestedAt = now();
    const result = await workflowRepository.entries.delete(entryId, {
      createCleanupJob: (sourceId) => buildSourceVectorCleanupJob({ sourceId, requestedAt }),
      reason: payload.reason
    });
    if (!result?.ok) {
      return wantsCompactEntryMutationResponse(payload)
        ? Result.fail(result?.error || "Entry not found", { code: result?.code })
        : Result.fail(result?.error || "Entry not found", { code: result?.code, state: await readWorkflowResponseState({ entries: [], sources: [] }) });
    }
    const entry = result.entry || {};
    const sourceIds = normalizeSourceIds(result.sourceIds || entry.sourceIds || []);
    const queuedJobs = Array.isArray(result.cleanupJobs) ? result.cleanupJobs : [];
    const vectorDelete = queuedJobs.length
      ? { queued: true, jobIds: queuedJobs.map((job) => job.id) }
      : await conditionallyDeleteSources(vectorStore, sourceIds);
    await appendEntryDeleteAudit({ payload, entry, entryId, sourceIds, vectorDelete });
    return {
      ok: true,
      ...(wantsCompactEntryMutationResponse(payload)
        ? {}
        : { state: await readWorkflowResponseState({ entries: [], sources: [] }) }),
      deletedEntryId: entryId
    };
  }

  async function appendEntryDeleteAudit({ payload, entry, entryId, sourceIds, vectorDelete }) {
    const event = {
      actor: payload.actor || "当前用户",
      entry,
      entryId,
      title: entry.title,
      type: entry.type,
      sourceIds,
      vectorDelete
    };
    if (eventBus?.emit) {
      await eventBus.emit(ENTRY_EVENTS.DELETED, event);
      return;
    }
    await appendAuditEvent("entry.delete", {
      actor: event.actor,
      entryId: event.entryId,
      title: event.title,
      type: event.type,
      sourceIds: event.sourceIds,
      vectorDelete: event.vectorDelete
    });
  }

  return { deleteEntry };
}

async function conditionallyDeleteSources(vectorStore, sourceIds = []) {
  if (!sourceIds.length) return { skipped: true, reason: "no-sources" };
  if (typeof vectorStore?.deleteBySourceIdIfUnreferenced !== "function") {
    return { skipped: true, reason: "conditional-delete-unavailable" };
  }
  const results = await Promise.all(sourceIds.map((sourceId) => vectorStore.deleteBySourceIdIfUnreferenced(sourceId)));
  return {
    ok: results.every((result) => result?.ok),
    deletedDocuments: results.reduce((total, result) => total + Number(result?.deletedDocuments || 0), 0),
    results
  };
}

module.exports = {
  createEntryDeleteActionService
};
