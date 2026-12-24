"use strict";

const { Result } = require("../../../shared/result.js");

function createPostgresEntityWatchStore({ query } = {}) {
  async function upsertEntityWatch(watch = {}) {
    const result = await query(`
      INSERT INTO wiki_entity_watches
        (id, actor, ref_type, ref_id, label, channels, created_at, updated_at)
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $7)
      ON CONFLICT (actor, ref_type, ref_id) DO UPDATE SET
        label = EXCLUDED.label,
        channels = EXCLUDED.channels,
        updated_at = EXCLUDED.updated_at
      RETURNING *
    `, [
      watch.id, watch.actor, watch.refType, watch.refId, watch.label,
      JSON.stringify(watch.channels || ["in_app"]), watch.createdAt
    ]);
    return Result.ok({ watch: mapWatchRow(result?.rows?.[0] || {}) });
  }

  async function deleteEntityWatch({ actor = "", refType = "", refId = "" } = {}) {
    const result = await query(`
      DELETE FROM wiki_entity_watches
      WHERE actor = $1 AND ref_type = $2 AND ref_id = $3
      RETURNING id
    `, [actor, refType, refId]);
    return Result.ok({ removed: result?.rows?.length || 0 });
  }

  async function listEntityWatches({ actor = "" } = {}) {
    const result = await query(`
      SELECT *
      FROM wiki_entity_watches
      WHERE actor = $1
      ORDER BY updated_at DESC, id
    `, [actor]);
    return (result?.rows || []).map(mapWatchRow);
  }

  async function listEntityWatchChanges({ actor = "", limit = 30 } = {}) {
    const result = await query(`
      WITH watched AS (
        SELECT actor, ref_type, ref_id, label, created_at, last_seen_at
        FROM wiki_entity_watches
        WHERE actor = $1
      ),
      changes AS (
        SELECT w.ref_type, w.ref_id, COALESCE(NULLIF(w.label, ''), e.title, w.ref_id) AS label,
               v.id AS version_id, v.version_no, v.reason, v.actor AS changed_by,
               v.source, v.created_at, w.last_seen_at
        FROM watched w
        JOIN wiki_entry_versions v ON w.ref_type = 'wiki_entry' AND v.entry_id = w.ref_id
        LEFT JOIN wiki_entries e ON e.id = w.ref_id
        WHERE v.created_at >= w.created_at
        UNION ALL
        SELECT w.ref_type, w.ref_id, COALESCE(NULLIF(w.label, ''), c.title, w.ref_id) AS label,
               v.id AS version_id, v.version_no, v.reason, v.actor AS changed_by,
               v.source, v.created_at, w.last_seen_at
        FROM watched w
        JOIN wiki_us_company_versions v ON w.ref_type = 'us_company' AND v.company_id = w.ref_id
        LEFT JOIN wiki_us_companies c ON c.id = w.ref_id
        WHERE v.created_at >= w.created_at
      )
      SELECT *
      FROM changes
      ORDER BY created_at DESC, version_id DESC
      LIMIT $2
    `, [actor, limit]);
    return (result?.rows || []).map(mapChangeRow);
  }

  async function markEntityWatchesSeen({ actor = "", refType = "", refId = "", seenAt = "" } = {}) {
    const params = [actor, seenAt];
    const filters = [];
    if (refType) {
      params.push(refType);
      filters.push(`ref_type = $${params.length}`);
    }
    if (refId) {
      params.push(refId);
      filters.push(`ref_id = $${params.length}`);
    }
    const result = await query(`
      UPDATE wiki_entity_watches
      SET last_seen_at = $2, updated_at = $2
      WHERE actor = $1${filters.length ? ` AND ${filters.join(" AND ")}` : ""}
      RETURNING id
    `, params);
    return Result.ok({ marked: result?.rows?.length || 0, seenAt });
  }

  return {
    upsertEntityWatch,
    deleteEntityWatch,
    listEntityWatches,
    listEntityWatchChanges,
    markEntityWatchesSeen
  };
}

function mapWatchRow(row = {}) {
  return {
    id: row.id || "",
    actor: row.actor || "",
    refType: row.ref_type || "",
    refId: row.ref_id || "",
    label: row.label || "",
    channels: Array.isArray(row.channels) ? row.channels : [],
    lastSeenAt: row.last_seen_at ? new Date(row.last_seen_at).toISOString() : "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : "",
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : ""
  };
}

function mapChangeRow(row = {}) {
  const createdAt = row.created_at ? new Date(row.created_at).toISOString() : "";
  const lastSeenAt = row.last_seen_at ? new Date(row.last_seen_at).toISOString() : "";
  return {
    refType: row.ref_type || "",
    refId: row.ref_id || "",
    label: row.label || "",
    versionId: row.version_id || "",
    versionNo: Number(row.version_no || 0),
    reason: row.reason || "",
    changedBy: row.changed_by || "",
    source: row.source || "",
    createdAt,
    unread: !lastSeenAt || createdAt > lastSeenAt
  };
}

module.exports = {
  createPostgresEntityWatchStore,
  mapChangeRow,
  mapWatchRow
};
