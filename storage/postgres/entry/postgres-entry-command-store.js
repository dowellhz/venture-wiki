"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { createEntryUpdatedEvent } = require("../../../entry/entry-updated-event.js");

const IMMUTABLE_MAINTENANCE_FIELDS = new Set(["id", "type", "title", "status", "createdAt"]);

function createPostgresEntryCommandStore({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient,
  recordEntryVersionWithClient,
  appendOutboxEventWithClient,
  appendAuditEventWithClient
} = {}) {
  async function commitManualEntryCreation(payload = {}) {
    return commitVersionedMutation({ ...payload, createOnly: true });
  }

  async function commitVersionedEntryMutation(payload = {}) {
    return commitVersionedMutation({ ...payload, createOnly: false });
  }

  async function commitEntryMaintenancePatch({
    entryId = "",
    expectedRevision = null,
    patch = {},
    actor = "legacy-data-maintenance",
    reason = "Legacy Entry maintenance patch",
    source = "legacy_data_backfill",
    changedFields = []
  } = {}) {
    const id = String(entryId || "").trim();
    const cleanPatch = Object.fromEntries(Object.entries(patch || {}).filter(
      ([key, value]) => value !== undefined && !IMMUTABLE_MAINTENANCE_FIELDS.has(key)
    ));
    if (!id) return Result.fail("Entry required");
    if (!Object.keys(cleanPatch).length) return Result.ok({ entryId: id, changed: false });
    return commitVersionedMutation({
      entry: { id, entryRevision: expectedRevision },
      entryPatch: cleanPatch,
      actor,
      reason,
      source,
      changedFields: changedFields.length ? changedFields : Object.keys(cleanPatch),
      createOnly: false
    });
  }

  async function commitVersionedMutation({
    entry = null,
    actor = "当前用户",
    reason = "人工编辑已发布内容",
    source = "manual_edit",
    changedFields = [],
    entryPatch = null,
    createOnly = false
  } = {}) {
    const entryId = String(entry?.id || "").trim();
    if (!entryId) return Result.fail("Entry required");
    const expectedRevision = normalizeExpectedRevision(entry.entryRevision);
    if (!createOnly && expectedRevision === null) return Result.fail("Entry revision required");
    return withClient((client) => withTransaction(client, async (tx, { rollback }) => {
      const locked = await tx.query(
        "SELECT revision, data FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE",
        [entryId]
      );
      if (createOnly && locked.rows?.length) {
        return rollback(Result.fail("Entry already exists", { code: "ENTRY_ALREADY_EXISTS" }));
      }
      if (!createOnly && !locked.rows?.length) {
        return rollback(Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND" }));
      }
      const actualRevision = Number(locked.rows?.[0]?.revision || 0);
      if (!createOnly && expectedRevision !== actualRevision) {
        return rollback(Result.fail("Entry revision conflict", {
          code: "ENTRY_REVISION_CONFLICT",
          expectedRevision,
          actualRevision,
          staleWriteRejected: true
        }));
      }
      const targetEntry = entryPatch
        ? {
            ...(locked.rows[0].data || {}),
            ...entryPatch,
            id: entryId,
            entryRevision: actualRevision
          }
        : entry;
      const prepared = await prepareEntryForStorage(targetEntry);
      const version = await recordEntryVersionWithClient(tx, {
        entry: prepared.entry,
        actor,
        reason,
        source
      });
      if (!version?.ok) return rollback(Result.fail(version?.error || "Entry version write failed"));
      const versionedEntry = {
        ...prepared.entry,
        currentVersionId: version.id,
        currentVersionNo: version.versionNo
      };
      const revision = await upsertEntryWithClient(tx, versionedEntry);
      if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: versionedEntry,
        aggregateRevision: revision,
        actor,
        reason,
        changedFields,
        correlationId: `${source}:${entryId}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-entry-command:${source}:${entryId}:revision-${revision}`,
        type: createOnly ? "entry.create" : "entry.update",
        at: targetEntry.updatedAt || new Date().toISOString(),
        detail: { actor, entryId, title: targetEntry.title || "", reason, source, versionId: version.id || "" }
      });
      return Result.ok({
        entryId,
        entry: { ...targetEntry, currentVersionId: version.id, currentVersionNo: version.versionNo },
        changed: true,
        revision,
        versionId: version.id || "",
        versionNo: version.versionNo || ""
      });
    })).catch((error) => Result.fail(error, { entryId }));
  }

  return { commitManualEntryCreation, commitVersionedEntryMutation, commitEntryMaintenancePatch };
}

function normalizeExpectedRevision(value) {
  if (value === undefined || value === null || value === "") return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : null;
}

module.exports = { createPostgresEntryCommandStore };
