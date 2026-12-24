"use strict";

const { createEntryUpdatedEvent } = require("../../../entry/entry-updated-event.js");
const {
  normalizeStringArray,
  normalizeUsedByIds
} = require("../../../entry/source-link-legacy-normalizer.js");
const { Result } = require("../../../shared/result.js");
const { rollback, withTransaction } = require("../../../shared/unit-of-work.js");
const {
  lockSourceIdsWithClient,
  lockSourceLinkWritesWithClient
} = require("../postgres-source-link-query.js");

function createPostgresEntrySourceLinkCommandStore({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertSourceWithClient,
  recordEntryVersionWithClient,
  appendOutboxEventWithClient,
  appendAuditEventWithClient
} = {}) {
  async function commitEntrySourceLinkMaintenance({
    entryId = "",
    expectedRevision = null,
    entryPatch = {},
    sourcePatches = [],
    actor = "legacy-data-backfill",
    reason = "Legacy source-link backfill",
    source = "legacy_source_link_backfill"
  } = {}) {
    const id = String(entryId || "").trim();
    const revision = normalizeExpectedRevision(expectedRevision);
    if (!id) return Result.fail("Entry required");
    if (revision === null) return Result.fail("Entry revision required");
    return withClient((client) => withTransaction(client, async (tx) => {
      await lockSourceLinkWritesWithClient(tx);
      const plannedSourceIds = normalizeStringArray([
        ...normalizeStringArray(entryPatch.sourceIds),
        ...sourcePatches.map((item) => item?.sourceId)
      ]);
      await lockSourceIdsWithClient(tx, plannedSourceIds);
      const locked = await tx.query(
        "SELECT revision, data FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE",
        [id]
      );
      if (!locked.rows?.length) return rollback(Result.fail("Entry not found", { code: "ENTRY_NOT_FOUND" }));
      const actualRevision = Number(locked.rows[0].revision || 0);
      if (revision !== actualRevision) {
        return rollback(Result.fail("Entry revision conflict", {
          code: "ENTRY_REVISION_CONFLICT",
          expectedRevision: revision,
          actualRevision,
          staleWriteRejected: true
        }));
      }
      const currentEntry = locked.rows[0].data || {};
      const reverse = await tx.query(
        "SELECT id FROM wiki_sources_core WHERE data->'usedBy' ? $1 FOR UPDATE",
        [id]
      );
      const allSourceIds = normalizeStringArray([
        ...normalizeStringArray(currentEntry.sourceIds),
        ...(reverse.rows || []).map((row) => row.id),
        ...plannedSourceIds
      ]);
      await lockSourceIdsWithClient(tx, allSourceIds);
      const sourceRows = allSourceIds.length
        ? await tx.query("SELECT id, data FROM wiki_sources_core WHERE id = ANY($1::text[]) FOR UPDATE", [allSourceIds])
        : { rows: [] };
      const sourceById = new Map((sourceRows.rows || []).map((row) => [String(row.id), row.data || {}]));
      const patchById = new Map(sourcePatches.map((item) => [String(item?.sourceId || "").trim(), item?.patch || {}]));
      const missingSourceIds = [...patchById.keys()].filter((sourceId) => sourceId && !sourceById.has(sourceId));
      if (missingSourceIds.length) {
        return rollback(Result.fail("Source not found", { code: "SOURCE_NOT_FOUND", missingSourceIds }));
      }
      for (const [sourceId, patch] of patchById) {
        if (!sourceId) continue;
        const current = sourceById.get(sourceId) || {};
        const next = {
          ...current,
          ...withoutUndefined(patch),
          id: current.id || sourceId
        };
        if (Array.isArray(patch.usedBy)) {
          next.usedBy = normalizeStringArray([
            ...normalizeUsedByIds(current.usedBy),
            ...normalizeUsedByIds(patch.usedBy)
          ]);
        }
        await upsertSourceWithClient(tx, next);
      }
      const desiredSourceIds = Object.hasOwn(entryPatch, "sourceIds")
        ? normalizeStringArray(entryPatch.sourceIds)
        : normalizeStringArray(currentEntry.sourceIds);
      const nextEntry = {
        ...currentEntry,
        ...withoutUndefined(entryPatch),
        id,
        sourceIds: desiredSourceIds,
        entryRevision: actualRevision
      };
      const prepared = await prepareEntryForStorage(nextEntry);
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
      const nextRevision = await upsertEntryWithClient(tx, versionedEntry);
      await appendOutboxEventWithClient(tx, createEntryUpdatedEvent({
        entry: versionedEntry,
        aggregateRevision: nextRevision,
        actor,
        reason,
        changedFields: ["sourceIds"],
        correlationId: `${source}:${id}`
      }));
      await appendAuditEventWithClient(tx, {
        id: `audit-entry-source-links:${id}:revision-${nextRevision}`,
        type: "entry.source-links.maintained",
        at: new Date().toISOString(),
        detail: { actor, entryId: id, sourceIds: desiredSourceIds, sourcePatchCount: patchById.size, reason, source }
      });
      return Result.ok({
        entryId: id,
        changed: true,
        revision: nextRevision,
        versionId: version.id || "",
        versionNo: version.versionNo || "",
        sourceIds: desiredSourceIds,
        sourcesUpdated: patchById.size
      });
    })).catch((error) => Result.fail(error, { entryId: id }));
  }

  return { commitEntrySourceLinkMaintenance };
}

function normalizeExpectedRevision(value) {
  if (value === undefined || value === null || value === "") return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : null;
}

function withoutUndefined(value = {}) {
  return Object.fromEntries(Object.entries(value || {}).filter(([, item]) => item !== undefined));
}

module.exports = { createPostgresEntrySourceLinkCommandStore };
