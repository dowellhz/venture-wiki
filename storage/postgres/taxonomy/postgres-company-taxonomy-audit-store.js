"use strict";

function createPostgresCompanyTaxonomyAuditStore({ query } = {}) {
  if (typeof query !== "function") throw new Error("Postgres company taxonomy audit query is required");

  async function readAuditInput() {
    const [entriesResult, taxonomyResult] = await Promise.all([
      query(`
        SELECT data, revision
        FROM wiki_entries
        WHERE entry_type = '公司'
        ORDER BY updated_at DESC NULLS LAST, title, id
      `),
      query(`
        SELECT taxonomy
        FROM wiki_company_directory_taxonomy
        WHERE state_key = 'default'
        LIMIT 1
      `)
    ]);
    return {
      entries: (entriesResult?.rows || []).map((row) => row.data
        ? { ...row.data, entryRevision: Number(row.revision || 0) }
        : null).filter(Boolean),
      taxonomy: taxonomyResult?.rows?.[0]?.taxonomy || []
    };
  }

  return { readAuditInput };
}

module.exports = { createPostgresCompanyTaxonomyAuditStore };
