const { Result } = require("../../shared/result.js");
const { writeEntryVersionWithClient } = require("./postgres-entry-version-writer.js");
const { rollback, withTransaction } = require("../../shared/unit-of-work.js");

function createPostgresEntryVersionStore({
  query,
  withClient
} = {}) {
  async function recordEntryVersion({ entry, actor = "", reason = "", source = "", diff = null } = {}) {
    if (!entry?.id) return Result.fail("entry required");
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        return writeEntryVersionWithClient(tx, { entry, actor, reason, source, diff });
      }).catch((error) => ({ ok: false, error: error.message }))
    ));
  }

  async function recordEntryVersionAndUpdatePointer({ entry, actor = "", reason = "", source = "", diff = null } = {}) {
    if (!entry?.id) return Result.fail("entry required");
    return withClient((client) => (
      withTransaction(client, async (tx) => {
        const locked = await tx.query("SELECT id FROM wiki_entries WHERE id = $1 FOR UPDATE", [entry.id]);
        if (!locked.rows?.length) {
          return rollback({ ok: false, error: "entry not found" });
        }
        const recorded = await writeEntryVersionWithClient(tx, { entry, actor, reason, source, diff });
        const { id: versionId, versionNo } = recorded;
        await tx.query(`
          UPDATE wiki_entries
          SET data = jsonb_set(
                jsonb_set(data, '{currentVersionId}', to_jsonb($2::text), true),
                '{currentVersionNo}', to_jsonb($3::int),
                true
              ),
              revision = revision + 1,
              synced_at = now()
          WHERE id = $1
        `, [entry.id, versionId, versionNo]);
        return recorded;
      }).catch((error) => ({ ok: false, error: error.message }))
    ));
  }

  async function listEntryVersions(entryId, options = {}) {
    const limit = Math.max(1, Math.min(100, Number(options.limit) || 20));
    const offset = Math.max(0, Number(options.offset) || 0);
    const [result, countResult] = await Promise.all([
      query(`
      SELECT id, entry_id, version_no, reason, actor, source, created_at,
             snapshot->>'title' AS title,
             snapshot->>'type' AS entry_type
      FROM wiki_entry_versions
      WHERE entry_id = $1
      ORDER BY version_no DESC
      LIMIT $2 OFFSET $3
    `, [String(entryId || ""), limit, offset]),
      query("SELECT COUNT(*)::int AS total FROM wiki_entry_versions WHERE entry_id = $1", [String(entryId || "")])
    ]);
    const versions = (result?.rows || []).map((row) => ({
      id: row.id,
      entryId: row.entry_id,
      versionNo: row.version_no,
      title: row.title || "",
      type: row.entry_type || "",
      reason: row.reason || "",
      actor: row.actor || "",
      source: row.source || "",
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : ""
    }));
    const total = Number(countResult?.rows?.[0]?.total || versions.length);
    return { versions, total, limit, offset, hasMore: offset + versions.length < total };
  }

  async function getEntryVersion(versionId) {
    const result = await query(`
      SELECT id, entry_id, version_no, snapshot, diff, reason, actor, source, created_at
      FROM wiki_entry_versions
      WHERE id = $1
      LIMIT 1
    `, [String(versionId || "")]);
    return mapEntryVersion(result?.rows?.[0]);
  }

  async function getEntryVersionByNumber(entryId, versionNo) {
    const normalizedVersionNo = Number(versionNo);
    if (!String(entryId || "").trim() || !Number.isSafeInteger(normalizedVersionNo) || normalizedVersionNo < 1) return null;
    const result = await query(`
      SELECT id, entry_id, version_no, snapshot, diff, reason, actor, source, created_at
      FROM wiki_entry_versions
      WHERE entry_id = $1 AND version_no = $2
      LIMIT 1
    `, [String(entryId), normalizedVersionNo]);
    return mapEntryVersion(result?.rows?.[0]);
  }

  function mapEntryVersion(row) {
    if (!row) return null;
    return {
      id: row.id,
      entryId: row.entry_id,
      versionNo: row.version_no,
      snapshot: row.snapshot || {},
      diff: row.diff || null,
      reason: row.reason || "",
      actor: row.actor || "",
      source: row.source || "",
      createdAt: row.created_at ? new Date(row.created_at).toISOString() : ""
    };
  }

  return {
    recordEntryVersion,
    recordEntryVersionAndUpdatePointer,
    listEntryVersions,
    getEntryVersion,
    getEntryVersionByNumber
  };
}

module.exports = { createPostgresEntryVersionStore };
