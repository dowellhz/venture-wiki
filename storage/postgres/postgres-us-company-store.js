"use strict";

const { Result } = require("../../shared/result.js");
const { assertPipelineLeaseWithQuery, recordPipelineEffectWithQuery } = require("./knowledge-operations/postgres-pipeline-checkpoint-store.js");
const { rollback, withTransaction } = require("../../shared/unit-of-work.js");
const { applyCompanyRegionFields } = require("../../shared/company-region-field.js");
const {
  createPostgresUsCompanyFundingStore,
  replaceUsCompanyFundingBundleWithClient
} = require("./postgres-us-company-funding-store.js");
const {
  createPostgresUsCompanySourceSupplementStore
} = require("./us-company/postgres-us-company-source-supplement-store.js");
const {
  createPostgresUsCompanySourceReader
} = require("./us-company/postgres-us-company-source-reader.js");
const {
  dedupeCompaniesByName,
  normalizeCompanyNameForIdentity
} = require("./us-company/postgres-us-company-record-mapper.js");
const {
  createPostgresUsCompanyRecordStore,
  resolveUsCompanyIdForWriteWithQuery,
  upsertUsCompanyRecordWithQuery
} = require("./us-company/postgres-us-company-record-store.js");
const {
  createPostgresUsCompanyVersionStore
} = require("./us-company/postgres-us-company-version-store.js");
const {
  createPostgresUsCompanyRadarFundingUpdateStore
} = require("./us-company/postgres-us-company-radar-funding-update-store.js");

function createPostgresUsCompanyStore({
  query,
  withClient,
  stableHash,
  dateOrNull,
  appendOutboxEventWithClient = null
} = {}) {
  const { commitUsCompanySourceSupplement } = createPostgresUsCompanySourceSupplementStore({
    withClient,
    stableHash,
    dateOrNull,
    upsertUsCompanyRecordWithQuery
  });
  const {
    readUsCompanySources,
    readUsCompanySourcesByCompanyIds
  } = createPostgresUsCompanySourceReader({ query });
  const recordStore = createPostgresUsCompanyRecordStore({ query, dateOrNull });
  const versionStore = createPostgresUsCompanyVersionStore({ query });
  const { commitUsCompanyRadarFundingUpdate } = createPostgresUsCompanyRadarFundingUpdateStore({
    withClient,
    stableHash,
    dateOrNull,
    upsertUsCompanyRecordWithQuery,
    appendOutboxEventWithClient
  });

  async function commitUsCompanyPublish({ company = {}, sources = [], versions = [], fundingBundle = {}, meta = {} } = {}) {
    const normalizedCompany = applyCompanyRegionFields(company, { refreshAutomatic: true });
    return withClient((client) => withTransaction(client, async (tx) => {
      const effects = await assertPipelineLeaseWithQuery(tx.query.bind(tx), meta.pipelineLease);
      if (effects?.publish) return effects.publish;
      const companyId = await resolveUsCompanyIdForWriteWithQuery(tx.query.bind(tx), {
        id: normalizedCompany.id || meta.companyId || "",
        title: normalizedCompany.title || normalizedCompany.nameEn || normalizedCompany.companyName || meta.title || ""
      });
      if (!companyId) return rollback(Result.fail("US company required"));
      const effectiveCompany = { ...normalizedCompany, id: companyId };
      const effectiveSources = (Array.isArray(sources) ? sources : []).map((source, index) => ({
        ...source,
        id: `${companyId}:source_${index + 1}`,
        companyId
      }));
      const effectiveVersions = (Array.isArray(versions) ? versions : []).map((version, index) => ({
        ...version,
        id: `${companyId}:version_${Number(version.versionNo || version.version_no || index + 1) || index + 1}`,
        snapshot: { ...(version.snapshot || {}), id: companyId }
      }));
      await upsertUsCompanyRecordWithQuery(tx.query.bind(tx), companyId, effectiveCompany, meta, { dateOrNull });
      const fundingResult = await replaceUsCompanyFundingBundleWithClient(tx, companyId, fundingBundle, {
        appendOutboxEventWithClient
      });
      if (!fundingResult?.ok) return fundingResult;
      const supportResult = await replaceUsCompanySupportWithClient(tx, companyId, effectiveSources, effectiveVersions, {
        stableHash,
        dateOrNull
      });
      const result = {
        ok: true,
        companyId,
        sources: supportResult.sources,
        versions: supportResult.versions,
        claims: fundingResult.claims,
        canonicalEvents: fundingResult.canonicalEvents,
        sourceRevision: fundingResult.sourceRevision,
        companyTitle: effectiveCompany.title,
        classification: effectiveCompany.directoryCategoryClassification
      };
      await recordPipelineEffectWithQuery(tx.query.bind(tx), meta.pipelineLease, "publish", result);
      return result;
    }));
  }

  async function replaceUsCompanySupport(companyId = "", sources = [], versions = []) {
    const id = String(companyId || "").trim();
    if (!id) return Result.fail("US company required");
    return withClient((client) => withTransaction(client, (tx) => (
      replaceUsCompanySupportWithClient(tx, id, sources, versions, { stableHash, dateOrNull })
    )));
  }

  async function commitUsCompanyFundingParticipantRepair({
    company = {},
    fundingBundle = {},
    version = {},
    meta = {}
  } = {}) {
    const companyId = String(company.id || meta.companyId || "").trim();
    if (!companyId) return Result.fail("US company required");
    const normalizedCompany = applyCompanyRegionFields(company, { refreshAutomatic: true });
    return withClient((client) => withTransaction(client, async (tx) => {
      await upsertUsCompanyRecordWithQuery(tx.query.bind(tx), companyId, normalizedCompany, meta, { dateOrNull });
      const fundingResult = await replaceUsCompanyFundingBundleWithClient(tx, companyId, fundingBundle, {
        appendOutboxEventWithClient
      });
      if (!fundingResult?.ok) return fundingResult;
      const versionResult = await appendUsCompanyVersion(tx, companyId, {
        ...version,
        source: version.source || "us_company_funding_participant_repair"
      }, { dateOrNull });
      return {
        ok: true,
        companyId,
        versionId: versionResult.versionId,
        versionNo: versionResult.versionNo,
        claims: fundingResult.claims,
        canonicalEvents: fundingResult.canonicalEvents,
        sourceRevision: fundingResult.sourceRevision
      };
    }));
  }

  async function commitUsCompanyFundingCorrection({
    company = {},
    fundingBundle = {},
    version = {},
    meta = {}
  } = {}) {
    const companyId = String(company.id || meta.companyId || "").trim();
    if (!companyId) return Result.fail("US company required");
    const normalizedCompany = applyCompanyRegionFields(company, { refreshAutomatic: true });
    return withClient((client) => withTransaction(client, async (tx) => {
      await upsertUsCompanyRecordWithQuery(
        tx.query.bind(tx),
        companyId,
        normalizedCompany,
        meta,
        { dateOrNull }
      );
      const fundingResult = await replaceUsCompanyFundingBundleWithClient(tx, companyId, fundingBundle, {
        appendOutboxEventWithClient
      });
      if (!fundingResult?.ok) return fundingResult;
      const versionResult = await appendUsCompanyVersion(tx, companyId, version, { dateOrNull });
      return {
        ok: true,
        companyId,
        versionId: versionResult.versionId,
        versionNo: versionResult.versionNo,
        claims: fundingResult.claims,
        canonicalEvents: fundingResult.canonicalEvents,
        sourceRevision: fundingResult.sourceRevision
      };
    }));
  }

  async function commitUsCompanyProfileV2Backfill({
    before = null,
    nextCompany = null,
    actor = "company-profile-v2-backfill",
    reason = "回填共享公司结构化档案 V2"
  } = {}) {
    const companyId = String(before?.id || "").trim();
    const expectedUpdatedAt = String(before?.updatedAt || before?.updated_at || "").trim();
    if (!companyId || nextCompany?.id !== companyId) return Result.fail("matching before and nextCompany required");
    if (!expectedUpdatedAt) return Result.fail("US company updatedAt revision required");
    if (before.title !== nextCompany.title) return Result.fail("US company identity fields are immutable during profile backfill");
    return withClient((client) => withTransaction(client, async (tx) => {
      const locked = await tx.query(
        "SELECT title, status, summary, website, updated_at, created_at, data FROM wiki_us_companies WHERE id = $1 LIMIT 1 FOR UPDATE",
        [companyId]
      );
      const row = locked.rows?.[0];
      if (!row) return rollback(Result.fail("US company not found", { code: "US_COMPANY_NOT_FOUND" }));
      const actualUpdatedAt = row.updated_at ? new Date(row.updated_at).toISOString() : "";
      if (actualUpdatedAt !== new Date(expectedUpdatedAt).toISOString()) {
        return rollback(Result.fail("US company revision conflict", {
          code: "US_COMPANY_REVISION_CONFLICT",
          expectedRevision: expectedUpdatedAt,
          actualRevision: actualUpdatedAt,
          staleWriteRejected: true
        }));
      }
      const current = {
        ...(row.data || {}),
        id: companyId,
        title: row.title || row.data?.title || "",
        status: row.status || row.data?.status || "",
        summary: row.summary || row.data?.summary || "",
        website: row.website || row.data?.website || "",
        updatedAt: actualUpdatedAt,
        createdAt: row.created_at ? new Date(row.created_at).toISOString() : ""
      };
      await upsertUsCompanyRecordWithQuery(tx.query.bind(tx), companyId, nextCompany, {
        companyId,
        updatedAt: nextCompany.updatedAt || nextCompany.updated_at || ""
      }, { dateOrNull });
      const version = await appendUsCompanyVersion(tx, companyId, {
        snapshot: current,
        actor,
        reason: `${reason}前快照`,
        source: "company_profile_v2_backfill"
      }, { dateOrNull });
      return Result.ok({ companyId, versionId: version.versionId, versionNo: version.versionNo });
    }).catch((error) => Result.fail(error, { companyId })));
  }

  return {
    ...recordStore,
    readUsCompanySources,
    readUsCompanySourcesByCompanyIds,
    ...versionStore,
    commitUsCompanyPublish,
    commitUsCompanyFundingCorrection,
    commitUsCompanyFundingParticipantRepair,
    commitUsCompanyProfileV2Backfill,
    commitUsCompanyRadarFundingUpdate,
    commitUsCompanySourceSupplement,
    replaceUsCompanySupport
  };
}

async function appendUsCompanyVersion(tx, companyId, version = {}, { dateOrNull } = {}) {
  const current = await tx.query(
    "SELECT COALESCE(MAX(version_no), 0)::int AS max_version FROM wiki_us_company_versions WHERE company_id = $1",
    [companyId]
  );
  const versionNo = Number(current?.rows?.[0]?.max_version || 0) + 1;
  const versionId = `${companyId}:version_${versionNo}_${Date.now().toString(36)}`;
  await tx.query(`
    INSERT INTO wiki_us_company_versions (id, company_id, version_no, snapshot, diff, reason, actor, source, created_at)
    VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9)
  `, [
    versionId,
    companyId,
    versionNo,
    JSON.stringify(version.snapshot || {}),
    JSON.stringify(null),
    version.reason || "修正海外公司融资事实",
    version.actor || "system",
    version.source || "us_company_funding_correction",
    dateOrNull(version.createdAt) || new Date().toISOString()
  ]);
  return { versionId, versionNo };
}

async function replaceUsCompanySupportWithClient(tx, companyId, sources = [], versions = [], { stableHash, dateOrNull } = {}) {
  await tx.query("DELETE FROM wiki_us_company_sources WHERE company_id = $1", [companyId]);
  await tx.query("DELETE FROM wiki_us_company_versions WHERE company_id = $1", [companyId]);
  for (const [index, source] of (sources || []).entries()) {
    const sourceId = String(source.id || `${companyId}:source_${index + 1}`);
    await tx.query(`
      INSERT INTO wiki_us_company_sources (id, company_id, title, url, source_type, content_hash, data, created_at)
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
    `, [
      sourceId,
      companyId,
      source.title || "",
      source.url || source.path || source.sourceUrl || "",
      source.sourceType || source.type || "",
      stableHash(source),
      JSON.stringify({ ...source, companyId }),
      dateOrNull(source.createdAt || source.extractedAt || source.created_at) || new Date().toISOString()
    ]);
  }
  for (const [index, version] of (versions || []).entries()) {
    const versionId = String(version.id || `${companyId}:version_${index + 1}`);
    await tx.query(`
      INSERT INTO wiki_us_company_versions (id, company_id, version_no, snapshot, diff, reason, actor, source, created_at)
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9)
    `, [
      versionId,
      companyId,
      Number(version.versionNo || version.version_no || index + 1) || index + 1,
      JSON.stringify(version.snapshot || {}),
      JSON.stringify(version.diff || null),
      version.reason || "",
      version.actor || "",
      version.source || "",
      dateOrNull(version.createdAt || version.created_at) || new Date().toISOString()
    ]);
  }
  return { ok: true, companyId, sources: (sources || []).length, versions: (versions || []).length };
}

module.exports = {
  createPostgresUsCompanyStore,
  createPostgresUsCompanyFundingStore,
  dedupeCompaniesByName,
  normalizeCompanyNameForIdentity
};
