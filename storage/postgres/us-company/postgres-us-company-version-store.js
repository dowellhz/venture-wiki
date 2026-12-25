"use strict";

const { Result } = require("../../../shared/result.js");
const { rowToVersion } = require("./postgres-us-company-record-mapper.js");

function createPostgresUsCompanyVersionStore({ query, now = () => new Date() } = {}) {
  async function readUsCompanyVersions(companyId = "", options = {}) {
    const id = String(companyId || "").trim();
    if (!id) return [];
    const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
    const offset = Math.max(0, Number(options.offset || 0));
    const content = options.metadataOnly === true ? "" : "snapshot, diff, ";
    const result = await query(`
      SELECT id, company_id, version_no, ${content}reason, actor, source, created_at
      FROM wiki_us_company_versions
      WHERE company_id = $1
      ORDER BY version_no DESC NULLS LAST, created_at DESC NULLS LAST, id DESC
      LIMIT $2 OFFSET $3
    `, [id, limit, offset]);
    return (result?.rows || []).map(rowToVersion).filter(Boolean);
  }

  async function listUsCompanyVersions(companyId = "", options = {}) {
    const id = String(companyId || "").trim();
    if (!id) return { versions: [], total: 0, limit: 20, offset: 0, hasMore: false };
    const limit = Math.max(1, Math.min(100, Number(options.limit || 20)));
    const offset = Math.max(0, Number(options.offset || 0));
    const [versions, countResult] = await Promise.all([
      readUsCompanyVersions(id, { limit, offset }),
      query("SELECT COUNT(*)::int AS total FROM wiki_us_company_versions WHERE company_id = $1", [id])
    ]);
    const total = Number(countResult?.rows?.[0]?.total || versions.length);
    return { versions, total, limit, offset, hasMore: offset + versions.length < total };
  }

  async function getUsCompanyVersion(versionId = "") {
    const id = String(versionId || "").trim();
    if (!id) return null;
    const result = await query(`
      SELECT id, company_id, version_no, snapshot, diff, reason, actor, source, created_at
      FROM wiki_us_company_versions
      WHERE id = $1
      LIMIT 1
    `, [id]);
    return rowToVersion(result?.rows?.[0] || null);
  }

  async function recordUsCompanyVersion({
    company = {},
    actor = "",
    reason = "",
    source = "manual_edit"
  } = {}) {
    const companyId = String(company.id || "").trim();
    if (!companyId) return Result.fail("US company required");
    const current = await query(
      "SELECT COALESCE(MAX(version_no), 0)::int AS max_version FROM wiki_us_company_versions WHERE company_id = $1",
      [companyId]
    );
    const versionNo = Number(current?.rows?.[0]?.max_version || 0) + 1;
    const currentTime = now();
    const versionId = `${companyId}:version_${versionNo}_${currentTime.getTime().toString(36)}`;
    const createdAt = currentTime.toISOString();
    await query(`
      INSERT INTO wiki_us_company_versions (id, company_id, version_no, snapshot, diff, reason, actor, source, created_at)
      VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9)
    `, [
      versionId,
      companyId,
      versionNo,
      JSON.stringify(company || {}),
      JSON.stringify(null),
      reason || "",
      actor || "",
      source || "",
      createdAt
    ]);
    return { ok: true, id: versionId, versionNo, companyId, createdAt };
  }

  return {
    readUsCompanyVersions,
    listUsCompanyVersions,
    getUsCompanyVersion,
    recordUsCompanyVersion
  };
}

module.exports = { createPostgresUsCompanyVersionStore };
