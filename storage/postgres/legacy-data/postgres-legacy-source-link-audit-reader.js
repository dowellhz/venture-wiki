"use strict";

const { normalizeStringArray } = require("./legacy-audit-utils.js");

function createPostgresLegacySourceLinkAuditReader({ query } = {}) {
  if (typeof query !== "function") throw new TypeError("query is required");

  async function readSourceLinkAuditBundles(entryIds = []) {
    const ids = normalizeStringArray(entryIds);
    const bundles = new Map(ids.map((id) => [id, { entry: null, sources: [], reverseSourceIds: [] }]));
    if (!ids.length) return bundles;
    const entryResult = await query(`
      SELECT id, data
      FROM wiki_entries
      WHERE id = ANY($1::text[])
    `, [ids]);
    const sourceIdsByEntry = new Map();
    const allSourceIds = new Set();
    for (const row of entryResult?.rows || []) {
      const id = String(row.id || "").trim();
      if (!bundles.has(id)) continue;
      const entry = { ...(row.data || {}), id: row.data?.id || id };
      const sourceIds = normalizeStringArray(entry.sourceIds);
      bundles.get(id).entry = entry;
      sourceIdsByEntry.set(id, new Set(sourceIds));
      for (const sourceId of sourceIds) allSourceIds.add(sourceId);
    }
    const sourceResult = await query(`
      SELECT id, data
      FROM wiki_sources_core
      WHERE id = ANY($2::text[])
         OR (
           jsonb_typeof(data->'usedBy') = 'array'
           AND data->'usedBy' ?| $1::text[]
         )
      ORDER BY id
    `, [ids, [...allSourceIds]]);
    groupSources({ bundles, sourceIdsByEntry, rows: sourceResult?.rows || [] });
    return bundles;
  }

  return { readSourceLinkAuditBundles };
}

function groupSources({ bundles, sourceIdsByEntry, rows }) {
  for (const row of rows) {
    const sourceId = String(row.id || "").trim();
    const source = { ...(row.data || {}), id: row.data?.id || sourceId };
    const linkedEntryIds = new Set(normalizeStringArray(source.usedBy));
    for (const [entryId, sourceIds] of sourceIdsByEntry) {
      if (sourceIds.has(sourceId)) linkedEntryIds.add(entryId);
    }
    for (const entryId of linkedEntryIds) {
      if (!bundles.has(entryId)) continue;
      const bundle = bundles.get(entryId);
      bundle.sources.push(source);
      if (normalizeStringArray(source.usedBy).includes(entryId)) {
        bundle.reverseSourceIds.push(sourceId);
      }
    }
  }
}

module.exports = { createPostgresLegacySourceLinkAuditReader };
