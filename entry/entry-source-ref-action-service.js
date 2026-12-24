"use strict";

const { Result } = require("../shared/result.js");
const { createAuditRecorder } = require("../shared/service-decorators.js");
const { EntryCommandExecutor } = require("./commands/entry-command.js");
const {
  IgnoreEntrySourceWarningCommand,
  RemoveEntrySourceRefCommand
} = require("./commands/entry-action-commands.js");
const { ENTRY_EVENTS } = require("../shared/domain-events.js");
const { buildSourceVectorCleanupJob } = require("./source-vector-cleanup-job.js");

function createEntrySourceRefActionService({
  canUseSourceRefRepository,
  now,
  appendAuditEvent,
  postgresWikiStore,
  readWorkflowResponseState,
  eventBus = null,
  legacyStateAdapter = null
} = {}) {
  const audit = createAuditRecorder(appendAuditEvent);
  const commandExecutor = new EntryCommandExecutor({ audit });

  async function removeEntrySourceRef(payload) {
    return commandExecutor.execute(new RemoveEntrySourceRefCommand(payload, {
      removeEntrySourceRef: removeEntrySourceRefOperation
    }));
  }

  async function removeEntrySourceRefOperation(payload) {
    if (canUseSourceRefRepository()) return removeEntrySourceRefWithRepository(payload);
    const entryId = String(payload.entryId || "").trim();
    const sourceId = String(payload.sourceId || "").trim();
    const refKind = String(payload.refKind || "");
    const refIndex = Number(payload.refIndex);
    if (!legacyStateAdapter?.removeEntrySourceRef) {
      return Result.fail("Entry source ref repository unavailable", { state: await readWorkflowResponseState({ entries: [], sources: [] }) });
    }
    const result = await legacyStateAdapter.removeEntrySourceRef(payload);
    if (!result?.ok) return result;
    await audit.record("entry.source_ref.remove", {
      actor: payload.actor || "当前用户",
      entryId,
      sourceId,
      refKind,
      refIndex,
      vectorDelete: result.vectorDelete
    });
    await emitEntryUpdated(entryId, payload.actor, "移除来源引用");
    return result;
  }

  async function ignoreEntrySourceWarning(payload) {
    return commandExecutor.execute(new IgnoreEntrySourceWarningCommand(payload, {
      ignoreEntrySourceWarning: ignoreEntrySourceWarningOperation
    }));
  }

  async function ignoreEntrySourceWarningOperation(payload) {
    if (canUseSourceRefRepository()) return ignoreEntrySourceWarningWithRepository(payload);
    const entryId = String(payload.entryId || "").trim();
    const sourceId = String(payload.sourceId || "").trim();
    if (!legacyStateAdapter?.ignoreEntrySourceWarning) {
      return Result.fail("Entry source ref repository unavailable", { state: await readWorkflowResponseState({ entries: [], sources: [] }) });
    }
    const result = await legacyStateAdapter.ignoreEntrySourceWarning(payload);
    if (!result?.ok) return result;
    await audit.record("entry.source_warning.ignore", {
      actor: payload.actor || "当前用户",
      entryId,
      sourceId,
      reason: payload.reason || "人工忽略来源归属警告"
    });
    await emitEntryUpdated(entryId, payload.actor, "忽略来源归属警告");
    return result;
  }

  async function removeEntrySourceRefWithRepository(payload) {
    const entryId = String(payload.entryId || "").trim();
    const sourceId = String(payload.sourceId || "").trim();
    const refKind = String(payload.refKind || "");
    const refIndex = Number(payload.refIndex);
    const updatedAt = now();
    if (typeof postgresWikiStore?.removeEntrySourceRef === "function") {
      const result = await postgresWikiStore.removeEntrySourceRef(entryId, sourceId, {
        refKind,
        refIndex,
        updatedAt,
        cleanupJob: buildSourceVectorCleanupJob({ sourceId, requestedAt: updatedAt })
      });
      if (!result?.ok) return Result.fail(result?.error || "Entry source reference removal failed");
      const vectorDelete = result.cleanupQueued
        ? { queued: true, jobId: result.cleanupJobId }
        : { skipped: true, reason: "source-still-linked" };
      await recordSourceRefRemoval(payload, { entryId, sourceId, refKind, refIndex, vectorDelete });
      return {
        ok: true,
        state: await readWorkflowResponseState({ entries: [result.entry], sources: [result.source] }),
        vectorDelete
      };
    }
    return Result.fail("Entry source reference command unavailable", {
      state: await readWorkflowResponseState({ entries: [], sources: [] })
    });
  }

  async function recordSourceRefRemoval(payload, detail) {
    await audit.record("entry.source_ref.remove", {
      actor: payload.actor || "当前用户",
      ...detail
    });
    await emitEntryUpdated(detail.entryId, payload.actor, "移除来源引用");
  }

  async function ignoreEntrySourceWarningWithRepository(payload) {
    const entryId = String(payload.entryId || "").trim();
    const sourceId = String(payload.sourceId || "").trim();
    const updatedAt = now();
    const reason = payload.reason || "人工忽略来源归属警告";
    if (typeof postgresWikiStore?.ignoreEntrySourceWarning === "function") {
      const result = await postgresWikiStore.ignoreEntrySourceWarning(entryId, sourceId, {
        updatedAt,
        reason,
        cleanupJob: buildSourceVectorCleanupJob({ sourceId, requestedAt: updatedAt })
      });
      if (!result?.ok) return Result.fail(result?.error || "Entry source warning ignore failed");
      const vectorDelete = result.cleanupQueued
        ? { queued: true, jobId: result.cleanupJobId }
        : { skipped: true, reason: "source-still-linked" };
      await recordSourceWarningIgnore(payload, { entryId, sourceId, reason, vectorDelete });
      return {
        ok: true,
        state: await readWorkflowResponseState({ entries: [result.entry], sources: [result.source] }),
        vectorDelete
      };
    }
    return Result.fail("Entry source warning command unavailable", {
      state: await readWorkflowResponseState({ entries: [], sources: [] })
    });
  }

  async function recordSourceWarningIgnore(payload, detail) {
    await audit.record("entry.source_warning.ignore", {
      actor: payload.actor || "当前用户",
      ...detail
    });
    await emitEntryUpdated(detail.entryId, payload.actor, "忽略来源归属警告");
  }

  async function emitEntryUpdated(entryId, actor, reason) {
    if (!eventBus?.emit || !entryId) return;
    await eventBus.emit(ENTRY_EVENTS.UPDATED, {
      actor: actor || "当前用户",
      entryId,
      reason
    });
  }

  return {
    removeEntrySourceRef,
    ignoreEntrySourceWarning
  };
}

module.exports = {
  createEntrySourceRefActionService
};
