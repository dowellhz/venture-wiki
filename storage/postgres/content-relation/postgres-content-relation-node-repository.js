"use strict";

function createPostgresContentRelationNodeRepository({ postgresWikiStore } = {}) {
  async function readCanonicalNodesByLabels({
    displayType,
    labels = [],
    limit = 100
  } = {}) {
    const normalizedLabels = Array.from(new Set((labels || [])
      .map(normalizeKey)
      .filter(Boolean)));
    if (!normalizedLabels.length) return [];
    const result = await postgresWikiStore.query(`
      SELECT id, display_type, canonical_ref_type, canonical_ref_id, label, normalized_key, data
      FROM content_relation_nodes
      WHERE display_type = $1
        AND normalized_key = ANY($2::text[])
        AND lifecycle_status = 'active'
        AND canonical_ref_type <> ''
        AND canonical_ref_id <> ''
        AND canonical_ref_type NOT IN (
          'source', 'radar_candidate', 'financing_radar_candidate', 'us_radar_candidate'
        )
      ORDER BY normalized_key, canonical_ref_type, canonical_ref_id
      LIMIT $3
    `, [
      String(displayType || "").trim(),
      normalizedLabels,
      Math.max(1, Math.min(Number(limit || 100), 500))
    ]);
    return (result.rows || []).map((row) => ({
      id: String(row.id || "").trim(),
      displayType: String(row.display_type || "").trim(),
      canonicalRefType: String(row.canonical_ref_type || "").trim(),
      canonicalRefId: String(row.canonical_ref_id || "").trim(),
      label: String(row.label || "").trim(),
      normalizedKey: String(row.normalized_key || "").trim(),
      data: row.data || {}
    }));
  }

  return { readCanonicalNodesByLabels };
}

function normalizeKey(value) {
  return String(value || "").trim().toLocaleLowerCase("zh-Hans-CN");
}

module.exports = {
  createPostgresContentRelationNodeRepository
};
