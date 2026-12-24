"use strict";

function createPostgresEntryPresentationStore({ query } = {}) {
  if (typeof query !== "function") throw new TypeError("presentation store query required");

  async function readEntryPresentation({ entryId, contentRevision, designVersion }) {
    const result = await query(`
      SELECT * FROM wiki_entry_presentations
      WHERE entry_id = $1 AND content_revision = $2 AND design_version = $3
      LIMIT 1
    `, [entryId, contentRevision, designVersion]);
    return mapRow(result?.rows?.[0]);
  }

  async function readLatestEntryPresentation(entryId) {
    const result = await query(`
      SELECT * FROM wiki_entry_presentations
      WHERE entry_id = $1
      ORDER BY updated_at DESC, id DESC
      LIMIT 1
    `, [entryId]);
    return mapRow(result?.rows?.[0]);
  }

  async function upsertEntryPresentation(record = {}) {
    const result = await query(`
      INSERT INTO wiki_entry_presentations (
        id, entry_id, content_revision, design_version, status, job_id,
        planning_mode, renderer, plan_path, pptx_path, file_sha256,
        slide_count, byte_size, warnings, error, created_at, updated_at,
        ready_at, stale_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
        $12, $13, $14::jsonb, $15, $16::timestamptz, $17::timestamptz,
        $18::timestamptz, $19::timestamptz
      )
      ON CONFLICT (entry_id, content_revision, design_version) DO UPDATE SET
        status = EXCLUDED.status,
        job_id = EXCLUDED.job_id,
        planning_mode = EXCLUDED.planning_mode,
        renderer = EXCLUDED.renderer,
        plan_path = EXCLUDED.plan_path,
        pptx_path = EXCLUDED.pptx_path,
        file_sha256 = EXCLUDED.file_sha256,
        slide_count = EXCLUDED.slide_count,
        byte_size = EXCLUDED.byte_size,
        warnings = EXCLUDED.warnings,
        error = EXCLUDED.error,
        updated_at = EXCLUDED.updated_at,
        ready_at = EXCLUDED.ready_at,
        stale_at = EXCLUDED.stale_at
      RETURNING *
    `, toParams(record));
    return mapRow(result?.rows?.[0]);
  }

  async function markEntryPresentationsStale(entryId, { exceptContentRevision = "", exceptDesignVersion = "", staleAt = new Date().toISOString() } = {}) {
    const result = await query(`
      UPDATE wiki_entry_presentations
      SET status = 'stale', stale_at = $4::timestamptz, updated_at = $4::timestamptz
      WHERE entry_id = $1
        AND status <> 'stale'
        AND NOT (content_revision = $2 AND design_version = $3)
    `, [entryId, exceptContentRevision, exceptDesignVersion, staleAt]);
    return { ok: true, changed: Number(result?.rowCount || 0) };
  }

  async function readEntryPresentationCandidates({ limit = 200 } = {}) {
    const safeLimit = Math.max(1, Math.min(1000, Number(limit) || 200));
    const result = await query(`
      SELECT data
      FROM wiki_entries
      WHERE entry_type = '速递'
        AND status = '已发布'
        AND COALESCE(data->>'renderMode', '') = 'markdown'
      ORDER BY updated_at DESC NULLS LAST, id
      LIMIT $1
    `, [safeLimit]);
    return (result?.rows || []).map((row) => row.data).filter(Boolean);
  }

  return {
    markEntryPresentationsStale,
    readEntryPresentation,
    readEntryPresentationCandidates,
    readLatestEntryPresentation,
    upsertEntryPresentation
  };
}

function toParams(record = {}) {
  return [
    record.id, record.entryId, record.contentRevision, record.designVersion,
    record.status || "queued", record.jobId || "", record.planningMode || "",
    record.renderer || "", record.planPath || "", record.pptxPath || "",
    record.fileSha256 || "", Number(record.slideCount || 0), Number(record.byteSize || 0),
    JSON.stringify(Array.isArray(record.warnings) ? record.warnings : []), record.error || "",
    record.createdAt || new Date().toISOString(), record.updatedAt || new Date().toISOString(),
    record.readyAt || null, record.staleAt || null
  ];
}

function mapRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    entryId: row.entry_id,
    contentRevision: row.content_revision,
    designVersion: row.design_version,
    status: row.status,
    jobId: row.job_id || "",
    planningMode: row.planning_mode || "",
    renderer: row.renderer || "",
    planPath: row.plan_path || "",
    pptxPath: row.pptx_path || "",
    fileSha256: row.file_sha256 || "",
    slideCount: Number(row.slide_count || 0),
    byteSize: Number(row.byte_size || 0),
    warnings: Array.isArray(row.warnings) ? row.warnings : [],
    error: row.error || "",
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    readyAt: toIso(row.ready_at),
    staleAt: toIso(row.stale_at)
  };
}

function toIso(value) {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toISOString();
}

module.exports = { createPostgresEntryPresentationStore };
