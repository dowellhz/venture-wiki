"use strict";

const { readMatchingCompanyEntryWithClient } = require("./postgres-company-match-candidate-store.js");

function createPostgresIngestContextStore({
  query,
  readCompanyDirectoryTaxonomy,
  readActiveSourcesByFingerprints
} = {}) {
  if (typeof query !== "function") throw new TypeError("query is required");
  if (typeof readCompanyDirectoryTaxonomy !== "function") {
    throw new TypeError("readCompanyDirectoryTaxonomy is required");
  }
  if (typeof readActiveSourcesByFingerprints !== "function") {
    throw new TypeError("readActiveSourcesByFingerprints is required");
  }

  async function readIngestContext({
    companyName = "",
    entryName = "",
    entryType = "公司",
    sourceFingerprints = []
  } = {}) {
    const type = String(entryType || "公司").trim() || "公司";
    const title = String(companyName || entryName || "").trim();
    const [companyTaxonomy, entries, sources, draftCount] = await Promise.all([
      readCompanyDirectoryTaxonomy(),
      readMatchingEntries({ title, type }),
      readActiveSourcesByFingerprints(sourceFingerprints, type),
      readDraftCount()
    ]);
    return {
      entries,
      drafts: [],
      sources,
      pipeline: [],
      companyTaxonomy: Array.isArray(companyTaxonomy) ? companyTaxonomy : [],
      draftCount
    };
  }

  async function readMatchingEntries({ title, type }) {
    if (!title) return [];
    if (type === "公司") {
      const company = await readMatchingCompanyEntryWithClient(query, {
        title,
        type,
        status: "已发布"
      });
      return company ? [company] : [];
    }
    const result = await query(`
      SELECT data
      FROM wiki_entries
      WHERE title = $1 AND entry_type = $2
      ORDER BY updated_at DESC NULLS LAST, id
    `, [title, type]);
    return (result?.rows || []).map((row) => row.data).filter(Boolean);
  }

  async function readDraftCount() {
    const result = await query("SELECT COUNT(*)::int AS total FROM wiki_drafts");
    return Number(result?.rows?.[0]?.total || 0);
  }

  return {
    readIngestContext
  };
}

module.exports = {
  createPostgresIngestContextStore
};
