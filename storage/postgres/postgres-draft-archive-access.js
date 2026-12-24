"use strict";

const { Result } = require("../../shared/result.js");
const { rollback, withTransaction } = require("../../shared/unit-of-work.js");
const { DRAFT_STATES, createDraftStateMachine } = require("../../entry/entry-state-machine.js");
const {
  lockSourceIdsWithClient,
  lockSourceLinkWritesWithClient
} = require("./postgres-source-link-query.js");

function createPostgresDraftArchiveStore({
  query,
  withClient,
  upsertDraftWithClient,
  upsertSourceWithClient,
  upsertPipelineItemWithClient,
  stableHash,
  dateOrNull
} = {}) {
  async function readDraftArchivalCandidates(limit = 500) {
    const requestedLimit = Math.max(1, Math.min(Number(limit) || 500, 1000));
    const result = await query(`
      SELECT CASE
        WHEN COALESCE(data->>'createdAt', '') = '' AND created_at IS NOT NULL
          THEN jsonb_set(data, '{createdAt}', to_jsonb(created_at), true)
        ELSE data
      END AS data,
      content_hash
      FROM wiki_drafts
      WHERE COALESCE(data->>'lifecycleStatus', '') NOT IN ('已发布', '已归档', '已退回')
        AND COALESCE(data->>'status', '') NOT IN (
          'published', 'rejected', 'archived', 'removed', 'discarded', 'cancelled',
          '已发布', '已退回', '已归档'
        )
        AND COALESCE(data #>> '{researchPlan,supersession,status}', '') <> 'superseded'
      ORDER BY created_at ASC NULLS LAST, id ASC
      LIMIT $1
    `, [requestedLimit]);
    return (result.rows || []).map((row) => attachDraftRevision(row.data, row.content_hash)).filter(Boolean);
  }

  async function archiveDraftRecord({
    draftId,
    expectedDraftRevision,
    archivedAt = "",
    archiveReason = "manual-review-dismissed",
    patch = {}
  } = {}) {
    const id = String(draftId || "").trim();
    if (!id) return Result.fail("draft required");
    const expectedRevision = String(expectedDraftRevision || "").trim();
    if (!expectedRevision) return Result.fail("draft revision required", { code: "DRAFT_REVISION_REQUIRED" });
    return withClient((client) => withTransaction(client, async (tx) => {
      await lockSourceLinkWritesWithClient(tx);
      const result = await tx.query("SELECT data, content_hash FROM wiki_drafts WHERE id = $1 FOR UPDATE", [id]);
      const draft = result.rows?.[0]?.data || null;
      if (!draft) return { ok: true, skipped: true, reason: "draft_missing" };
      const currentStatus = String(draft.lifecycleStatus || "").trim();
      if ([DRAFT_STATES.PUBLISHED, DRAFT_STATES.REJECTED, DRAFT_STATES.ARCHIVED].includes(currentStatus)) {
        return { ok: true, skipped: true, reason: "terminal_status", draft };
      }
      const actualRevision = String(result.rows[0].content_hash || "");
      if (actualRevision !== expectedRevision) return rollback(draftRevisionConflict(expectedRevision, actualRevision));
      const timestamp = String(archivedAt || new Date().toISOString());
      const archived = {
        ...draft,
        ...(patch && typeof patch === "object" ? patch : {}),
        archivedAt: timestamp,
        archiveReason: String(archiveReason || "manual-review-dismissed")
      };
      const transition = createDraftStateMachine(archived, { now: () => timestamp, writeStatus: true })
        .transition(DRAFT_STATES.ARCHIVED, { touchUpdatedAt: false });
      if (!transition.ok) return rollback({ ok: false, error: transition.error });
      await upsertDraftWithClient(tx, archived, { stableHash, dateOrNull });
      return { ok: true, draft: archived };
    }).catch((error) => ({ ok: false, error: error.message })));
  }

  async function rejectDraftRecord({
    draftId,
    expectedDraftRevision,
    sourceIds = [],
    sourceVerified = "草稿已归档",
    pipelinePatch = {},
    archivedAt = "",
    archiveReason = "manual-review-dismissed"
  } = {}) {
    const id = String(draftId || "").trim();
    if (!id) return Result.fail("draft required");
    const expectedRevision = String(expectedDraftRevision || "").trim();
    if (!expectedRevision) return Result.fail("draft revision required", { code: "DRAFT_REVISION_REQUIRED" });
    const ids = uniqueStrings(sourceIds);
    return withClient((client) => withTransaction(client, async (tx) => {
      await lockSourceLinkWritesWithClient(tx);
      const draftResult = await tx.query("SELECT data, content_hash FROM wiki_drafts WHERE id = $1 FOR UPDATE", [id]);
      const draft = draftResult.rows?.[0]?.data || null;
      if (!draft) return rollback({ ok: false, error: "Draft not found" });
      const currentStatus = String(draft.lifecycleStatus || "").trim();
      if ([DRAFT_STATES.PUBLISHED, DRAFT_STATES.REJECTED, DRAFT_STATES.ARCHIVED].includes(currentStatus)) {
        return { ok: true, skipped: true, reason: "terminal_status", draft, sources: [], pipelineItems: [] };
      }
      const actualRevision = String(draftResult.rows[0].content_hash || "");
      if (actualRevision !== expectedRevision) return rollback(draftRevisionConflict(expectedRevision, actualRevision));
      const archiveTimestamp = String(archivedAt || new Date().toISOString());
      const archivedDraft = {
        ...draft,
        archivedAt: archiveTimestamp,
        archiveReason: String(archiveReason || "manual-review-dismissed")
      };
      const draftTransition = createDraftStateMachine(archivedDraft, { now: () => archiveTimestamp, writeStatus: true })
        .transition(DRAFT_STATES.ARCHIVED, { touchUpdatedAt: false });
      if (!draftTransition.ok) return rollback({ ok: false, error: draftTransition.error });
      const targetSourceIds = ids.length ? ids : uniqueStrings(draft.sourceIds);
      await lockSourceIdsWithClient(tx, targetSourceIds);
      await upsertDraftWithClient(tx, archivedDraft, { stableHash, dateOrNull });
      const sources = await readSourcesWithClient(tx, targetSourceIds);
      for (const source of sources) {
        source.verified = sourceVerified;
        await upsertSourceWithClient(tx, source, { stableHash, dateOrNull });
      }
      const sourceTitles = uniqueStrings(sources.map((source) => source.title));
      const pipelineItems = await readPipelineItemsWithClient(tx, sourceTitles);
      for (const item of pipelineItems) {
        Object.assign(item, pipelinePatch || {});
        await upsertPipelineItemWithClient(tx, item);
      }
      return { ok: true, draft: archivedDraft, sources, pipelineItems, cleanupJobs: [] };
    }).catch((error) => ({ ok: false, error: error.message })));
  }

  return {
    archiveDraftRecord,
    readDraftArchivalCandidates,
    rejectDraftRecord
  };
}

async function readSourcesWithClient(client, sourceIds = []) {
  if (!sourceIds.length) return [];
  const result = await client.query("SELECT data FROM wiki_sources_core WHERE id = ANY($1::text[])", [sourceIds]);
  return rowsToData(result);
}

async function readPipelineItemsWithClient(client, sourceTitles = []) {
  if (!sourceTitles.length) return [];
  const result = await client.query("SELECT data FROM wiki_pipeline_items WHERE title = ANY($1::text[])", [sourceTitles]);
  return rowsToData(result);
}

function uniqueStrings(values = []) {
  return Array.from(new Set((values || []).map((value) => String(value || "").trim()).filter(Boolean)));
}

function rowsToData(result = {}) {
  return (result?.rows || []).map((row) => row.data).filter(Boolean);
}

function attachDraftRevision(draft, contentHash) {
  return draft ? { ...draft, draftRevision: String(contentHash || "") } : null;
}

function draftRevisionConflict(expectedDraftRevision, actualDraftRevision) {
  return Result.fail("Draft revision conflict", {
    code: "DRAFT_REVISION_CONFLICT",
    expectedDraftRevision,
    actualDraftRevision,
    staleWriteRejected: true
  });
}

module.exports = {
  createPostgresDraftArchiveStore
};
