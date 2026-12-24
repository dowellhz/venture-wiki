"use strict";

const { withTransaction } = require("../../../shared/unit-of-work.js");
const {
  industryReportFromRow,
  normalizeStringArray,
  removeUndefinedValues
} = require("./legacy-audit-utils.js");
const {
  upsertJobWithClient,
  writeAppStateValueWithClient
} = require("./legacy-job-state-writer.js");
const {
  createPostgresLegacySourceLinkAuditReader
} = require("./postgres-legacy-source-link-audit-reader.js");
const {
  createPostgresLegacySourceLinkBackfillWriter
} = require("./postgres-legacy-source-link-backfill-writer.js");

function createPostgresLegacyDataAuditStore({
  query,
  withClient = null,
  entryContentStore = null,
  readEntryById = null,
  commitEntryMaintenancePatch = null,
  commitEntrySourceLinkMaintenance = null,
  close = null
} = {}) {
  if (typeof query !== "function") throw new Error("query is required");
  const { readBundleRefs } = createLegacyContentReader(entryContentStore);
  const { readSourceLinkAuditBundles } = createPostgresLegacySourceLinkAuditReader({ query });
  const { applySourceLinkBackfill } = createPostgresLegacySourceLinkBackfillWriter({
    readEntryById,
    commitEntrySourceLinkMaintenance
  });
  const readCompanyProfileAuditBundles = readSourceLinkAuditBundles;

  async function findLegacyReportEntryCandidates({ limit = 500, entryIds = [], types = ["行业", "速递"] } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 500, 5000));
    const safeEntryIds = normalizeStringArray(entryIds);
    const safeTypes = normalizeStringArray(types).length ? normalizeStringArray(types) : ["行业", "速递"];
    const params = [safeTypes];
    const filters = ["e.entry_type = ANY($1::text[])"];
    if (safeEntryIds.length) {
      params.push(safeEntryIds);
      filters.push(`e.id = ANY($${params.length}::text[])`);
    }
    params.push(safeLimit);
    const result = await query(`
      SELECT e.id
      FROM wiki_entries e
      LEFT JOIN wiki_industry_reports r ON r.entry_id = e.id
      WHERE ${filters.join(" AND ")}
        AND (
          r.entry_id IS NOT NULL
          OR COALESCE(e.data->>'companyIntroRef', '') <> ''
          OR COALESCE(e.data->>'companyIntro', '') <> ''
          OR COALESCE(e.data->>'industryReportId', '') <> ''
        )
      ORDER BY e.updated_at DESC NULLS LAST, e.id
      LIMIT $${params.length}
    `, params);
    return (result?.rows || []).map((row) => String(row.id || "").trim()).filter(Boolean);
  }

  async function readReportEntryAuditBundle(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return null;
    const [entryResult, reportResult] = await Promise.all([
      query("SELECT id, entry_type, data FROM wiki_entries WHERE id = $1 LIMIT 1", [id]),
      query("SELECT * FROM wiki_industry_reports WHERE entry_id = $1 LIMIT 1", [id])
    ]);
    const entry = entryResult?.rows?.[0]?.data || null;
    const report = reportResult?.rows?.[0] ? industryReportFromRow(reportResult.rows[0]) : null;
    if (!entry) return null;
    const refs = await readBundleRefs({ entry, report });
    return { entry, report, refs };
  }

  async function applyReportEntryBackfill(entryId, patch = {}, { client = null } = {}) {
    const id = String(entryId || "").trim();
    const cleanPatch = removeUndefinedValues(patch);
    if (!id || !Object.keys(cleanPatch).length) return { ok: true, entryId: id, changed: false };
    if (client) throw new Error("Legacy Entry maintenance patch no longer accepts a raw SQL client");
    if (typeof readEntryById !== "function" || typeof commitEntryMaintenancePatch !== "function") {
      throw new Error("Legacy Entry maintenance requires the revision-fenced Entry command");
    }
    const entry = await readEntryById(id);
    if (!entry) return { ok: false, entryId: id, changed: false, error: "Entry not found" };
    const result = await commitEntryMaintenancePatch({
      entryId: id,
      expectedRevision: entry.entryRevision,
      patch: cleanPatch,
      actor: "legacy-data-backfill",
      reason: "Legacy data backfill",
      source: "legacy_data_backfill",
      changedFields: Object.keys(cleanPatch)
    });
    if (result?.ok === false) return result;
    return { ...result, entryId: id, changed: true, patch: cleanPatch };
  }

  async function findSourceLinkCandidates({ limit = 500, entryIds = [] } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 500, 5000));
    const safeEntryIds = normalizeStringArray(entryIds);
    if (safeEntryIds.length) return safeEntryIds;
    const result = await query(`
      SELECT DISTINCT e.id
      FROM wiki_entries e
      WHERE (
        e.data ? 'sourceIds'
        AND (
          jsonb_typeof(e.data->'sourceIds') <> 'array'
          OR jsonb_array_length(e.data->'sourceIds') > 0
        )
      )
      OR EXISTS (
        SELECT 1
        FROM wiki_sources_core s
        WHERE jsonb_typeof(s.data->'usedBy') = 'array'
          AND s.data->'usedBy' ? e.id
      )
      ORDER BY e.id
      LIMIT $1
    `, [safeLimit]);
    return (result?.rows || []).map((row) => String(row.id || "").trim()).filter(Boolean);
  }

  async function readSourceLinkAuditBundle(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return null;
    const entryResult = await query("SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1", [id]);
    const entry = entryResult?.rows?.[0]?.data || null;
    if (!entry) return { entry: null, sources: [], reverseSourceIds: [] };
    const sourceIds = normalizeStringArray(entry.sourceIds);
    const sourceResult = await query(`
      SELECT data
      FROM wiki_sources_core
      WHERE id = ANY($1::text[])
         OR (jsonb_typeof(data->'usedBy') = 'array' AND data->'usedBy' ? $2)
      ORDER BY id
    `, [sourceIds, id]);
    const sources = (sourceResult?.rows || []).map((row) => row.data).filter(Boolean);
    const reverseSourceIds = sources
      .filter((source) => normalizeStringArray(source.usedBy).includes(id))
      .map((source) => source.id);
    return { entry, sources, reverseSourceIds };
  }

  async function readLegacyJobStateBundle() {
    const [legacyResult, jobResult] = await Promise.all([
      query("SELECT value FROM wiki_app_state WHERE key = 'jobs' LIMIT 1"),
      query("SELECT id, data FROM wiki_jobs ORDER BY updated_at DESC, id")
    ]);
    return {
      legacyJobs: legacyResult?.rows?.[0]?.value,
      jobs: (jobResult?.rows || []).map((row) => ({ ...(row.data || {}), id: row.id })).filter((job) => job.id)
    };
  }

  async function applyLegacyJobStateBackfill(patch = {}) {
    const jobsToUpsert = Array.isArray(patch.jobsToUpsert) ? patch.jobsToUpsert : [];
    const clearLegacyJobs = Boolean(patch.clearLegacyJobs);
    if (!jobsToUpsert.length && !clearLegacyJobs) return { ok: true, changed: false };
    const write = async (client) => {
      let jobsInserted = 0;
      let authoritativeConflicts = 0;
      for (const job of jobsToUpsert) {
        const result = await upsertJobWithClient(client, job);
        if (result.inserted) jobsInserted += 1;
        if (result.conflict) authoritativeConflicts += 1;
      }
      if (clearLegacyJobs) await writeAppStateValueWithClient(client, "jobs", []);
      return {
        ok: true,
        changed: Boolean(jobsInserted || clearLegacyJobs),
        jobsInserted,
        authoritativeConflicts,
        clearedLegacyJobs: clearLegacyJobs
      };
    };
    if (withClient) return withClient((client) => withTransaction(client, write));
    return write({ query });
  }

  async function findPersonDerivedCandidates({ limit = 500, entryIds = [] } = {}) {
    return findEntriesByType({ limit, entryIds, type: "人物" });
  }

  async function readPersonDerivedAuditBundle(entryId) {
    return { entry: await readEntryData(entryId) };
  }

  async function applyPersonDerivedBackfill(entryId, patch = {}) {
    return applyEntryDataPatch(entryId, patch);
  }

  async function findCompanyProfileCandidates({ limit = 500, entryIds = [] } = {}) {
    return findEntriesByType({ limit, entryIds, type: "公司" });
  }

  async function readCompanyProfileAuditBundle(entryId) {
    const bundle = await readSourceLinkAuditBundle(entryId);
    return { entry: bundle.entry, sources: bundle.sources };
  }

  async function applyCompanyProfileBackfill(entryId, patch = {}) {
    return applyEntryDataPatch(entryId, patch);
  }

  async function findEntriesByType({ limit = 500, entryIds = [], type = "" } = {}) {
    const safeLimit = Math.max(1, Math.min(Number(limit) || 500, 5000));
    const safeEntryIds = normalizeStringArray(entryIds);
    const params = [type];
    const filters = ["entry_type = $1"];
    if (safeEntryIds.length) {
      params.push(safeEntryIds);
      filters.push(`id = ANY($${params.length}::text[])`);
    }
    params.push(safeLimit);
    const result = await query(`
      SELECT id
      FROM wiki_entries
      WHERE ${filters.join(" AND ")}
      ORDER BY updated_at DESC NULLS LAST, id
      LIMIT $${params.length}
    `, params);
    return (result?.rows || []).map((row) => String(row.id || "").trim()).filter(Boolean);
  }

  async function readEntryData(entryId) {
    const id = String(entryId || "").trim();
    if (!id) return null;
    const result = await query("SELECT data FROM wiki_entries WHERE id = $1 LIMIT 1", [id]);
    return result?.rows?.[0]?.data || null;
  }

  async function applyEntryDataPatch(entryId, patch = {}) {
    return applyReportEntryBackfill(entryId, patch);
  }

  return {
    findLegacyReportEntryCandidates,
    readReportEntryAuditBundle,
    applyReportEntryBackfill,
    findSourceLinkCandidates,
    readSourceLinkAuditBundle,
    readSourceLinkAuditBundles,
    applySourceLinkBackfill,
    readLegacyJobStateBundle,
    applyLegacyJobStateBackfill,
    findPersonDerivedCandidates,
    readPersonDerivedAuditBundle,
    applyPersonDerivedBackfill,
    findCompanyProfileCandidates,
    readCompanyProfileAuditBundle,
    readCompanyProfileAuditBundles,
    applyCompanyProfileBackfill,
    close
  };
}

function createLegacyContentReader(entryContentStore) {
  async function readContentStatus(ref) {
    const safeRef = String(ref || "").trim();
    if (!safeRef) return { ref: "", exists: false, body: "", bytes: 0, error: "" };
    if (!entryContentStore?.readContent) return { ref: safeRef, exists: false, body: "", bytes: 0, error: "content store unavailable" };
    try {
      const body = await entryContentStore.readContent(safeRef);
      return { ref: safeRef, exists: true, body, bytes: Buffer.byteLength(String(body || "")), error: "" };
    } catch (error) {
      return { ref: safeRef, exists: false, body: "", bytes: 0, error: error?.message || String(error || "") };
    }
  }
  return {
    readBundleRefs: async ({ entry = {}, report = null } = {}) => ({
      entryContent: await readContentStatus(entry.companyIntroRef),
      reportContent: await readContentStatus(report?.reportRef)
    })
  };
}

module.exports = {
  createPostgresLegacyDataAuditStore,
  industryReportFromRow
};
