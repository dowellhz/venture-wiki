"use strict";

const { suppressDeletedEntryCandidatesWithClient } = require("./radar/postgres-radar-entry-deletion-store.js");
const { Result } = require("../../shared/result.js");
const { ReportQualityError } = require("../../report/report-quality-policy.js");
const { hydrateEntryContent } = require("../../entry/entry-content-store.js");
const { rollback, withTransaction } = require("../../shared/unit-of-work.js");
const { mergeStringArrays } = require("./postgres-entry-merge-utils.js");
const { applyCompanyRegionFields } = require("../../shared/company-region-field.js");
const {
  ignoreEntrySourceWarning: applyIgnoreEntrySourceWarning,
  removeEntrySourceReference
} = require("../../entry/entry-source-ref-model.js");
const { upsertJobWithClient } = require("./postgres-job-store.js");
const {
  SOURCE_HAS_WIKI_REFERENCE_SQL,
  lockSourceIdsWithClient,
  lockSourceLinkWritesWithClient
} = require("./postgres-source-link-query.js");
const {
  recordEntryDeleteTombstoneWithClient,
  readEntryDeleteTombstonesWithClient
} = require("./entry/postgres-entry-delete-tombstone-store.js");

function createPostgresEntryWriteStore({
  query,
  withClient,
  entryContentStore = null,
  prepareEntryForStorage,
  writeIndustryReportRecord,
  hydrateIndustryReportEntry,
  upsertSourceWithClient,
  prepareRadarDeletionSuppression,
  readCompanyDirectoryTaxonomy,
  upsertEntryDirectoryCategoriesWithClient,
  stableHash,
  dateOrNull
} = {}) {
  const entryStoreOptions = { stableHash, dateOrNull };

  async function saveEntryRecordLegacy(entry = {}) {
    if (!entry?.id) return Result.fail("entry required");
    if (entry.type === "公司") entry = applyCompanyRegionFields(entry, { refreshAutomatic: true });
    let result;
    try {
      result = await withClient((client) => withTransaction(client, async (tx) => {
        await lockSourceLinkWritesWithClient(tx);
        await lockSourceIdsWithClient(tx, entry.sourceIds || []);
        entry = {
          ...entry,
          sourceIds: mergeStringArrays(entry.sourceIds || [], await readSourceIdsForEntry(entry.id, tx))
        };
        const prepared = await prepareEntryForStorage(entry);
        await upsertEntryWithClient(tx, prepared.entry, entryStoreOptions);
        if (readCompanyDirectoryTaxonomy && upsertEntryDirectoryCategoriesWithClient) {
          const taxonomy = await readCompanyDirectoryTaxonomy(tx);
          await upsertEntryDirectoryCategoriesWithClient(tx, prepared.entry, { taxonomy, stableHash });
        }
        return prepared;
      }));
    } catch (error) {
      if (error instanceof ReportQualityError) {
        return Result.fail(error, { code: error.code, quality: error.quality });
      }
      throw error;
    }
    const { entry: storageEntry, industryReport } = result;
    if (industryReport) await writeIndustryReportRecord(industryReport);
    return { ok: true, entryId: storageEntry.id };
  }

  async function readSourceIdsForEntry(entryId = "", client = null) {
    const id = String(entryId || "").trim();
    if (!id) return [];
    const runQuery = client?.query ? client.query.bind(client) : query;
    const [entryResult, sourceResult] = await Promise.all([
      runQuery("SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1", [id]),
      runQuery("SELECT id FROM wiki_sources_core WHERE data->'usedBy' ? $1", [id])
    ]);
    const existing = entryResult?.rows?.[0]?.data || {};
    return mergeStringArrays(
      Array.isArray(existing.sourceIds) ? existing.sourceIds : [],
      (sourceResult?.rows || []).map((row) => row.id)
    );
  }

  async function removeEntrySourceRef(entryId = "", sourceId = "", options = {}) {
    const id = String(entryId || "").trim();
    const sourceRecordId = String(sourceId || "").trim();
    if (!id || !sourceRecordId) return Result.fail("entry and source required");
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        await lockSourceLinkWritesWithClient(tx);
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [sourceRecordId]);
        const [entryResult, sourceResult] = await Promise.all([
          tx.query("SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE", [id]),
          tx.query("SELECT data FROM wiki_sources_core WHERE id = $1 LIMIT 1 FOR UPDATE", [sourceRecordId])
        ]);
        const entry = entryResult.rows?.[0]?.data || null;
        const source = sourceResult.rows?.[0]?.data || null;
        if (!entry || !source) return rollback(Result.fail("Entry or source not found"));

        const updated = removeEntrySourceReference(entry, source, {
          refKind: String(options.refKind || ""),
          refIndex: Number(options.refIndex),
          updatedAt: options.updatedAt || ""
        });
        await upsertSourceWithClient(tx, updated.source, entryStoreOptions);
        await upsertEntryWithClient(tx, updated.entry, entryStoreOptions);
        const cleanup = await enqueueUnreferencedCleanupJobs(tx, [sourceRecordId], [options.cleanupJob], { dateOrNull });
        return {
          ok: true,
          entry: updated.entry,
          source: updated.source,
          sourceStillLinked: cleanup.linkedSourceIds.includes(sourceRecordId),
          cleanupQueued: cleanup.queuedJobs.length > 0,
          cleanupJobId: cleanup.queuedJobs[0]?.id || ""
        };
      }).catch((error) => Result.fail(error))
    ));
  }

  async function ignoreEntrySourceWarning(entryId = "", sourceId = "", options = {}) {
    const id = String(entryId || "").trim();
    const sourceRecordId = String(sourceId || "").trim();
    if (!id || !sourceRecordId) return Result.fail("entry and source required");
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        await lockSourceLinkWritesWithClient(tx);
        await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [sourceRecordId]);
        const [entryResult, sourceResult] = await Promise.all([
          tx.query("SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE", [id]),
          tx.query("SELECT data FROM wiki_sources_core WHERE id = $1 LIMIT 1 FOR UPDATE", [sourceRecordId])
        ]);
        const entry = entryResult.rows?.[0]?.data || null;
        const source = sourceResult.rows?.[0]?.data || null;
        if (!entry || !source) return rollback(Result.fail("Entry or source not found"));
        const updated = applyIgnoreEntrySourceWarning(entry, source, {
          updatedAt: options.updatedAt || "",
          reason: options.reason || ""
        });
        await upsertSourceWithClient(tx, updated.source, entryStoreOptions);
        await upsertEntryWithClient(tx, updated.entry, entryStoreOptions);
        const cleanup = await enqueueUnreferencedCleanupJobs(tx, [sourceRecordId], [options.cleanupJob], { dateOrNull });
        return {
          ok: true,
          entry: updated.entry,
          source: updated.source,
          cleanupQueued: cleanup.queuedJobs.length > 0,
          cleanupJobId: cleanup.queuedJobs[0]?.id || ""
        };
      }).catch((error) => Result.fail(error))
    ));
  }

  async function replaceEntrySourceLinks(entryId = "", sourceIds = [], options = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entry required");
    const desiredSourceIds = Array.from(new Set(
      (sourceIds || []).map((sourceId) => String(sourceId || "").trim()).filter(Boolean)
    ));
    const desired = new Set(desiredSourceIds);
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        await lockSourceLinkWritesWithClient(tx);
        for (const sourceId of desiredSourceIds.slice().sort()) {
          await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [sourceId]);
        }
        const entryResult = await tx.query("SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE", [id]);
        const entry = entryResult.rows?.[0]?.data || null;
        if (!entry) return rollback(Result.fail("Entry not found"));

        const linkedSourceResult = await tx.query("SELECT id, data FROM wiki_sources_core WHERE data->'usedBy' ? $1 FOR UPDATE", [id]);
        const linkedSources = linkedSourceResult.rows || [];
        const allSourceIds = Array.from(new Set([
          ...(entry.sourceIds || []),
          ...linkedSources.map((row) => row.id),
          ...desiredSourceIds
        ]));
        for (const sourceId of allSourceIds.filter((sourceId) => !desired.has(sourceId)).sort()) {
          await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [sourceId]);
        }
        const sourceResult = allSourceIds.length
          ? await tx.query("SELECT id, data FROM wiki_sources_core WHERE id = ANY($1::text[]) FOR UPDATE", [allSourceIds])
          : { rows: [] };
        const sourceOverrides = new Map((options.sourceRecords || [])
          .filter((source) => source?.id)
          .map((source) => [String(source.id), source]));
        for (const row of sourceResult.rows || []) {
          const source = sourceOverrides.get(row.id) || row.data || {};
          const usedBy = new Set((source.usedBy || []).map((value) => String(value || "").trim()).filter(Boolean));
          if (desired.has(row.id)) usedBy.add(id);
          else usedBy.delete(id);
          await upsertSourceWithClient(tx, { ...source, id: source.id || row.id, usedBy: [...usedBy] }, entryStoreOptions);
        }

        const nextEntry = {
          ...entry,
          sourceIds: desiredSourceIds,
          ...(options.updatedAt ? { updatedAt: options.updatedAt } : {})
        };
        await upsertEntryWithClient(tx, nextEntry, entryStoreOptions);
        return { ok: true, entryId: id, sourceIds: desiredSourceIds };
      }).catch((error) => Result.fail(error))
    ));
  }

  async function deleteEntryRecord(entryId, options = {}) {
    const id = String(entryId || "").trim();
    if (!id) return Result.fail("entry required");
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        await lockSourceLinkWritesWithClient(tx);
        const entryResult = await tx.query("SELECT data, revision FROM wiki_entries WHERE id = $1 LIMIT 1 FOR UPDATE", [id]);
        const entry = await hydrateIndustryReportEntry(await hydrateEntryContent(entryResult.rows?.[0]?.data || null, entryContentStore));
        if (!entry) {
          return rollback({ ok: false, error: "Entry not found" });
        }
        const actualRevision = Number(entryResult.rows[0].revision || 0);
        if (options.expectedRevision !== undefined && Number(options.expectedRevision) !== actualRevision) {
          return rollback({
            ok: false,
            code: "ENTRY_REVISION_CONFLICT",
            error: "Entry revision conflict",
            expectedRevision: Number(options.expectedRevision),
            actualRevision,
            staleWriteRejected: true
          });
        }
        const sourceIds = Array.from(new Set((entry.sourceIds || []).map((sourceId) => String(sourceId || "").trim()).filter(Boolean)));
        for (const sourceId of sourceIds.slice().sort()) {
          await tx.query("SELECT pg_advisory_xact_lock(hashtext($1))", [sourceId]);
        }
        const radarSuppression = await suppressDeletedEntryCandidatesWithClient(tx, entry, {
          prepareSuppression: prepareRadarDeletionSuppression,
          now: new Date().toISOString(), reason: options.reason
        });
        await deleteEntryDerivedRowsWithClient(tx, id);
        await tx.query("DELETE FROM wiki_entries WHERE id = $1", [id]);
        await recordEntryDeleteTombstoneWithClient(tx, entry, new Date());
        if (sourceIds.length) {
          const sourceRows = await tx.query("SELECT data FROM wiki_sources_core WHERE id = ANY($1::text[]) FOR UPDATE", [sourceIds]);
          for (const row of sourceRows.rows || []) {
            const source = row.data || {};
            source.usedBy = (Array.isArray(source.usedBy) ? source.usedBy : []).filter((usedBy) => usedBy !== id);
            await upsertSourceWithClient(tx, source, entryStoreOptions);
          }
        }
        const cleanupJobs = typeof options.createCleanupJob === "function"
          ? sourceIds.map((sourceId) => options.createCleanupJob(sourceId)).filter(Boolean)
          : options.cleanupJobs;
        const cleanup = await enqueueUnreferencedCleanupJobs(tx, sourceIds, cleanupJobs, { dateOrNull });
        return { ok: true, entry, sourceIds, cleanupJobs: cleanup.queuedJobs, radarSuppressionCommitted: true, radarSuppression };
      }).catch((error) => Result.fail(error, { code: error.code }))
    ));
  }

  return {
    writeEntryRecord: saveEntryRecordLegacy,
    ignoreEntrySourceWarning,
    removeEntrySourceRef,
    replaceEntrySourceLinks,
    readSourceIdsForEntry,
    deleteEntryRecord
  };
}

async function enqueueUnreferencedCleanupJobs(client, sourceIds = [], cleanupJobs = [], { dateOrNull } = {}) {
  const jobsBySourceId = new Map((cleanupJobs || [])
    .filter((job) => job?.id && job?.payload?.sourceId)
    .map((job) => [String(job.payload.sourceId), job]));
  const queuedJobs = [];
  const linkedSourceIds = [];
  for (const sourceId of Array.from(new Set(sourceIds)).sort()) {
    const linkResult = await client.query(SOURCE_HAS_WIKI_REFERENCE_SQL, [sourceId]);
    if (linkResult.rows?.[0]?.linked) {
      linkedSourceIds.push(sourceId);
      continue;
    }
    const job = jobsBySourceId.get(sourceId);
    if (!job) continue;
    await upsertJobWithClient(client, job, { dateOrNull });
    queuedJobs.push(job);
  }
  return { queuedJobs, linkedSourceIds };
}

async function upsertEntryWithClient(client, entry = {}, { stableHash, dateOrNull } = {}) {
  if (!entry?.id) return;
  if (client && typeof client !== "function") {
    await lockSourceLinkWritesWithClient(client);
    await lockSourceIdsWithClient(client, entry.sourceIds || []);
  }
  const runQuery = typeof client === "function" ? client : (...args) => client.query(...args);
  const result = await runQuery(`
    INSERT INTO wiki_entries (id, title, entry_type, status, updated_at, content_hash, data)
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      entry_type = EXCLUDED.entry_type,
      status = EXCLUDED.status,
      updated_at = EXCLUDED.updated_at,
      content_hash = EXCLUDED.content_hash,
      data = EXCLUDED.data,
      revision = wiki_entries.revision + 1,
      synced_at = now()
    RETURNING revision
  `, [
    String(entry.id),
    entry.title || "",
    entry.type || "",
    entry.status || "",
    dateOrNull(entry.updatedAt),
    stableHash(entry),
    JSON.stringify(entry || {})
  ]);
  return Number(result?.rows?.[0]?.revision || 0);
}

async function deleteEntryDerivedRowsWithClient(client, entryId = "") {
  const id = String(entryId || "").trim();
  if (!id) return;
  await client.query("DELETE FROM wiki_entry_directory_categories WHERE entry_id = $1", [id]);
  await client.query("DELETE FROM wiki_entry_versions WHERE entry_id = $1", [id]);
  await client.query("DELETE FROM wiki_industry_reports WHERE entry_id = $1", [id]);
  await client.query("DELETE FROM wiki_lint_findings WHERE target_type = 'entry' AND target_id = $1", [id]);
  await client.query("DELETE FROM wiki_lint_executions WHERE target_id = $1", [id]);
  await client.query("DELETE FROM research_graph_mentions WHERE report_entry_id = $1", [id]);
  await client.query("DELETE FROM research_graph_edges WHERE report_entry_id = $1", [id]);
  await client.query("UPDATE research_graph_nodes SET entry_id = NULL, updated_at = now() WHERE entry_id = $1", [id]);
}

async function clearEntryDeleteTombstoneWithClient(client, entryId = "") {
  const id = String(entryId || "").trim();
  if (!id) return;
  await client.query("DELETE FROM wiki_entry_delete_tombstones WHERE entry_id=$1", [id]);
}

module.exports = {
  createPostgresEntryWriteStore,
  upsertEntryWithClient,
  deleteEntryDerivedRowsWithClient,
  enqueueUnreferencedCleanupJobs,
  lockSourceIdsWithClient,
  recordEntryDeleteTombstoneWithClient,
  clearEntryDeleteTombstoneWithClient,
  readEntryDeleteTombstonesWithClient
};
