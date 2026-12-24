"use strict";

const { Result } = require("../../../shared/result.js");
const { applyCompanyRegionFields } = require("../../../shared/company-region-field.js");
const { withTransaction } = require("../../../shared/unit-of-work.js");
const { replaceUsCompanyFundingBundleWithClient } = require("../postgres-us-company-funding-store.js");

function createPostgresUsCompanyRadarFundingUpdateStore({
  withClient,
  stableHash,
  dateOrNull,
  upsertUsCompanyRecordWithQuery,
  appendOutboxEventWithClient = null
} = {}) {
  async function commitUsCompanyRadarFundingUpdate({
    company = {},
    source = null,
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
      if (source?.id) await upsertRadarSource(tx, companyId, source, { stableHash, dateOrNull });
      const versionResult = await appendRadarVersion(tx, companyId, version, { dateOrNull });
      return {
        ok: true,
        companyId,
        sourceAdded: Boolean(source?.id),
        versionId: versionResult.versionId,
        versionNo: versionResult.versionNo,
        claims: fundingResult.claims,
        canonicalEvents: fundingResult.canonicalEvents,
        sourceRevision: fundingResult.sourceRevision
      };
    }));
  }

  return { commitUsCompanyRadarFundingUpdate };
}

async function upsertRadarSource(tx, companyId, source, { stableHash, dateOrNull }) {
  await tx.query(`
    INSERT INTO wiki_us_company_sources (id, company_id, title, url, source_type, content_hash, data, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
    ON CONFLICT (id) DO UPDATE SET
      title = EXCLUDED.title,
      url = EXCLUDED.url,
      source_type = EXCLUDED.source_type,
      content_hash = EXCLUDED.content_hash,
      data = EXCLUDED.data
  `, [
    source.id,
    companyId,
    source.title || source.url || "US radar funding source",
    source.url || source.sourceUrl || "",
    source.sourceType || source.type || "funding_news",
    stableHash(source),
    JSON.stringify({ ...source, companyId }),
    dateOrNull(source.createdAt) || new Date().toISOString()
  ]);
}

async function appendRadarVersion(tx, companyId, version, { dateOrNull }) {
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
    version.reason || "海外雷达更新已有公司融资事件",
    version.actor || "US radar",
    version.source || "us_company_radar_funding_update",
    dateOrNull(version.createdAt) || new Date().toISOString()
  ]);
  return { versionId, versionNo };
}

module.exports = { createPostgresUsCompanyRadarFundingUpdateStore };
