"use strict";

const { Result } = require("../../../shared/result.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");

function createPostgresEntryRegenerationCommitService({
  withClient,
  prepareEntryForStorage,
  upsertEntryWithClient,
  upsertIndustryReportWithClient,
  upsertSourceWithClient,
  upsertDraftWithClient,
  upsertPipelineItemWithClient,
  sourceStoreOptions = {}
} = {}) {
  async function commitRegenerationDraftState({
    entry,
    expectedEntryRevision,
    sources = [],
    draft = null,
    pipelineItem = null
  } = {}) {
    if (!entry?.id || !draft?.id || !pipelineItem?.id) return Result.fail("entry, draft and pipeline item required");
    const expectedRevision = normalizeEntryRevision(expectedEntryRevision);
    if (expectedRevision === null) {
      return Result.fail("expected entry revision required", {
        code: "ENTRY_REVISION_REQUIRED",
        entryId: entry.id
      });
    }
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        const locked = await tx.query(
          "SELECT revision FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE",
          [entry.id]
        );
        const actualRevision = locked.rows?.[0] ? Number(locked.rows[0].revision || 0) : null;
        if (actualRevision !== expectedRevision) {
          await retainRegenerationConflictArtifacts(tx, {
            sources,
            draft,
            pipelineItem,
            expectedRevision,
            actualRevision
          });
          return Result.fail("Entry changed during regeneration; generated draft retained for review.", {
            code: "ENTRY_REVISION_CONFLICT",
            entryId: entry.id,
            expectedRevision,
            actualRevision,
            retainedDraftId: draft.id,
            contentRetained: true,
            retryable: true,
            staleWriteRejected: true
          });
        }
        const prepared = await prepareEntryForStorage(entry);
        await upsertEntryWithClient(tx, prepared.entry);
        if (prepared.industryReport) await upsertIndustryReportWithClient(tx, prepared.industryReport);
        for (const source of sources || []) {
          await upsertSourceWithClient(tx, source, sourceStoreOptions);
        }
        await upsertDraftWithClient(tx, draft);
        await upsertPipelineItemWithClient(tx, pipelineItem);
        return { ok: true, entryId: entry.id, draftId: draft.id };
      }).catch((error) => ({ ok: false, error: error.message }))
    ));
  }

  async function retainRegenerationConflictArtifacts(tx, {
    sources = [],
    draft,
    pipelineItem,
    expectedRevision,
    actualRevision
  } = {}) {
    const sourceRecords = (sources || []).filter((source) => source?.id);
    const sourceIds = Array.from(new Set(sourceRecords.map((source) => String(source.id))));
    const existing = sourceIds.length
      ? await tx.query("SELECT id FROM wiki_sources_core WHERE id = ANY($1::text[])", [sourceIds])
      : { rows: [] };
    const existingIds = new Set((existing.rows || []).map((row) => String(row.id)));
    for (const source of sourceRecords) {
      if (!existingIds.has(String(source.id))) await upsertSourceWithClient(tx, source, sourceStoreOptions);
    }
    const reason = "条目在重新生成期间已更新，本次草稿已保留，请基于最新版本重试。";
    await upsertDraftWithClient(tx, {
      ...draft,
      regenerationRetention: {
        status: "entry_revision_conflict",
        reason,
        retryable: true,
        expectedEntryRevision: expectedRevision,
        actualEntryRevision: actualRevision
      }
    });
    await upsertPipelineItemWithClient(tx, {
      ...pipelineItem,
      status: "待重试",
      error: reason,
      retryable: true,
      retainedDraftId: draft.id
    });
  }

  return { commitRegenerationDraftState };
}

function normalizeEntryRevision(value) {
  if (value === null || value === undefined || value === "") return null;
  const revision = Number(value);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : null;
}

module.exports = { createPostgresEntryRegenerationCommitService };
