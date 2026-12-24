"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresMeetingPrepRepository({ query } = {}) {
  if (typeof query !== "function") throw new Error("meeting-prep postgres query is required");

  async function save(brief = {}) {
    if (!brief.id || (!brief.companyId && !brief.companyName && !brief.subjectName)) {
      return Result.fail("meeting brief id and research subject are required");
    }
    const result = await query(`
      WITH existing AS (
        SELECT id, latest_version
        FROM wiki_meeting_prep_briefs
        WHERE id = $1
          AND $10 <> ''
          AND COALESCE(data->>'generationId', '') = $10
        LIMIT 1
      ), aggregate AS (
        INSERT INTO wiki_meeting_prep_briefs (
          id, company_id, company_name, meeting_at, purpose, status,
          latest_version, data, created_at, updated_at
        )
        SELECT $1,$2,$3,$4,$5,$6,1,$7::jsonb,now(),now()
        WHERE NOT EXISTS (SELECT 1 FROM existing)
        ON CONFLICT (id) DO UPDATE SET
          company_id = EXCLUDED.company_id,
          company_name = EXCLUDED.company_name,
          meeting_at = EXCLUDED.meeting_at,
          purpose = EXCLUDED.purpose,
          status = EXCLUDED.status,
          latest_version = wiki_meeting_prep_briefs.latest_version + 1,
          data = EXCLUDED.data,
          updated_at = now()
        RETURNING id, latest_version
      ), selected AS (
        SELECT id, latest_version, false AS write_version FROM existing
        UNION ALL
        SELECT id, latest_version, true AS write_version FROM aggregate
        LIMIT 1
      ), version AS (
        INSERT INTO wiki_meeting_prep_brief_versions (
          brief_id, version, data, source_ids, quality, created_at
        )
        SELECT id, latest_version, $7::jsonb, $8::jsonb, $9::jsonb, now()
        FROM selected
        WHERE write_version
        RETURNING version
      )
      SELECT latest_version AS version FROM selected
    `, [
      brief.id,
      brief.companyId || "",
      brief.companyName || "",
      brief.meetingAt,
      brief.purpose || "intro",
      brief.status || "draft",
      JSON.stringify(brief),
      JSON.stringify(brief.sourceIds || []),
      JSON.stringify(brief.quality || {}),
      String(brief.generationId || "").trim()
    ]);
    return Result.ok({ briefId: brief.id, version: Number(result?.rows?.[0]?.version || 1) });
  }

  async function getLatest(id = "") {
    const result = await query(`
      SELECT data, latest_version
      FROM wiki_meeting_prep_briefs
      WHERE id = $1
      LIMIT 1
    `, [String(id || "")]);
    const row = result?.rows?.[0];
    return row ? { ...row.data, version: Number(row.latest_version || 0) } : null;
  }

  async function listByCompany(companyId = "", { limit = 20, offset = 0 } = {}) {
    const result = await query(`
      SELECT data, latest_version
      FROM wiki_meeting_prep_briefs
      WHERE company_id = $1
      ORDER BY meeting_at DESC, updated_at DESC
      LIMIT $2 OFFSET $3
    `, [
      String(companyId || ""),
      boundedInteger(limit, 20, 1, 100),
      boundedInteger(offset, 0, 0, 10000)
    ]);
    return (result?.rows || []).map((row) => ({
      ...row.data,
      version: Number(row.latest_version || 0)
    }));
  }

  async function listVersions(id = "", { limit = 20 } = {}) {
    const result = await query(`
      SELECT version, data, source_ids, quality, created_at
      FROM wiki_meeting_prep_brief_versions
      WHERE brief_id = $1
      ORDER BY version DESC
      LIMIT $2
    `, [String(id || ""), boundedInteger(limit, 20, 1, 100)]);
    return (result?.rows || []).map((row) => ({
      ...row.data,
      version: Number(row.version || 0),
      sourceIds: row.source_ids || row.data?.sourceIds || [],
      quality: row.quality || row.data?.quality || {},
      versionCreatedAt: row.created_at
    }));
  }

  async function findRelated(request = {}, { limit = 3 } = {}) {
    const companyName = String(request.companyName || "").trim();
    const subjectName = String(request.subjectName || "").trim();
    const attendeeNames = stringArray(request.attendeeNames);
    if (!companyName && !subjectName && !attendeeNames.length) return [];
    const result = await query(`
      SELECT data, latest_version, updated_at
      FROM wiki_meeting_prep_briefs
      WHERE
        ($1 <> '' AND lower(company_name) = lower($1))
        OR ($2 <> '' AND lower(data->>'subjectName') = lower($2))
        OR (
          jsonb_typeof(data->'attendeeNames') = 'array'
          AND data->'attendeeNames' ?| $3::text[]
        )
      ORDER BY updated_at DESC
      LIMIT $4
    `, [
      companyName,
      subjectName,
      attendeeNames,
      boundedInteger(limit, 3, 1, 10)
    ]);
    return (result?.rows || []).map((row) => ({
      ...row.data,
      version: Number(row.latest_version || 0),
      previousUpdatedAt: row.updated_at
    }));
  }

  return { findRelated, getLatest, listByCompany, listVersions, save };
}

function boundedInteger(value, fallback, min, max) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) ? Math.max(min, Math.min(number, max)) : fallback;
}

function stringArray(value) {
  return (Array.isArray(value) ? value : [])
    .map((item) => String(item || "").trim())
    .filter(Boolean);
}

module.exports = { createPostgresMeetingPrepRepository };
