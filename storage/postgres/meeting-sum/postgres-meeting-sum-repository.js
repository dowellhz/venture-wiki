"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresMeetingSumRepository({ query } = {}) {
  if (typeof query !== "function") throw new Error("meeting-sum postgres query is required");

  async function save(report = {}) {
    if (!report.id || !report.requestId || !report.sourceDocument?.sha256) {
      return Result.fail("meeting-sum report id, request id and document hash are required");
    }
    try {
      const result = await query(`
        WITH aggregate AS (
          INSERT INTO wiki_meeting_sum_reports (
            id, request_id, company_name, status, document_sha256,
            latest_version, data, created_at, updated_at
          )
          VALUES ($1,$2,$3,$4,$5,1,$6::jsonb,now(),now())
          ON CONFLICT (id) DO UPDATE SET
            request_id = EXCLUDED.request_id,
            company_name = EXCLUDED.company_name,
            status = EXCLUDED.status,
            document_sha256 = EXCLUDED.document_sha256,
            latest_version = wiki_meeting_sum_reports.latest_version + 1,
            data = EXCLUDED.data,
            updated_at = now()
          RETURNING id, latest_version
        ), version AS (
          INSERT INTO wiki_meeting_sum_report_versions (
            report_id, version, status, data, source_ids, quality, created_at
          )
          SELECT id, latest_version, $4, $6::jsonb, $7::jsonb, $8::jsonb, now()
          FROM aggregate
          RETURNING version
        )
        SELECT version FROM version
      `, [
        report.id,
        report.requestId,
        report.companyName || "",
        report.status || "processing",
        report.sourceDocument.sha256,
        JSON.stringify(report),
        JSON.stringify(report.sourceIds || []),
        JSON.stringify(report.quality || {})
      ]);
      return Result.ok({
        reportId: report.id,
        version: Number(result?.rows?.[0]?.version || 1)
      });
    } catch (error) {
      return Result.fail(error);
    }
  }

  async function getLatest(id = "") {
    const result = await query(`
      SELECT data, latest_version
      FROM wiki_meeting_sum_reports
      WHERE id = $1
      LIMIT 1
    `, [clean(id)]);
    const row = result?.rows?.[0];
    return row ? { ...row.data, version: Number(row.latest_version || 0) } : null;
  }

  async function listVersions(id = "", { limit = 20 } = {}) {
    const result = await query(`
      SELECT version, status, data, source_ids, quality, created_at
      FROM wiki_meeting_sum_report_versions
      WHERE report_id = $1
      ORDER BY version DESC
      LIMIT $2
    `, [clean(id), boundedInteger(limit, 20, 1, 100)]);
    return (result?.rows || []).map((row) => ({
      ...row.data,
      version: Number(row.version || 0),
      status: row.status || row.data?.status || "",
      sourceIds: row.source_ids || row.data?.sourceIds || [],
      quality: row.quality || row.data?.quality || {},
      versionCreatedAt: row.created_at
    }));
  }

  async function getLatestByRequestId(requestId = "") {
    const result = await query(`
      SELECT data, latest_version
      FROM wiki_meeting_sum_reports
      WHERE request_id = $1
      ORDER BY updated_at DESC
      LIMIT 1
    `, [clean(requestId)]);
    const row = result?.rows?.[0];
    return row ? { ...row.data, version: Number(row.latest_version || 0) } : null;
  }

  async function listByCompany(companyName = "", { limit = 20, offset = 0 } = {}) {
    const result = await query(`
      SELECT data, latest_version, updated_at
      FROM wiki_meeting_sum_reports
      WHERE lower(company_name) = lower($1)
      ORDER BY updated_at DESC
      LIMIT $2 OFFSET $3
    `, [
      clean(companyName),
      boundedInteger(limit, 20, 1, 100),
      boundedInteger(offset, 0, 0, 10000)
    ]);
    return (result?.rows || []).map((row) => ({
      ...row.data,
      version: Number(row.latest_version || 0),
      updatedAt: row.updated_at
    }));
  }

  return { getLatest, getLatestByRequestId, listByCompany, listVersions, save };
}

function boundedInteger(value, fallback, min, max) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) ? Math.max(min, Math.min(number, max)) : fallback;
}

function clean(value) {
  return String(value || "").trim();
}

module.exports = { createPostgresMeetingSumRepository };
