"use strict";

const { ENTRY_STATES } = require("../../../entry/entry-state-machine.js");

function createPostgresMcpContentStore({ query }) {
  async function search(text, limit = 12) {
    const patterns = text.split(/\s+/u).filter(Boolean)
      .map(term => `%${term.replace(/[%_\\]/g, char => `\\${char}`)}%`);
    const result = await query(`SELECT resource_type, resource_id, title, data->>'type' AS type
      FROM wiki_search_documents
      WHERE data->>'status' = $1 AND search_text ILIKE ALL($2::text[])
      ORDER BY CASE WHEN title ILIKE ANY($2::text[]) THEN 0 ELSE 1 END,
        updated_at DESC NULLS LAST, resource_type, resource_id
      LIMIT $3`, [ENTRY_STATES.PUBLISHED, patterns, limit]);
    return result.rows;
  }
  async function fetch(kind, id) {
    const table = kind === "entry" ? "wiki_entries" : kind === "us_company" ? "wiki_us_companies" : null;
    if (!table) return null;
    const result = await query(`SELECT id, title, status, data FROM ${table}
      WHERE id = $1 AND status = $2`, [id, ENTRY_STATES.PUBLISHED]);
    const row = result.rows[0];
    return row ? { ...row.data, id: row.id, title: row.title, status: row.status } : null;
  }
  return { search, fetch };
}

module.exports = { createPostgresMcpContentStore };
