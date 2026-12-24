"use strict";

const { canonicalizeSearchResultUrl } = require("../../../shared/search-result-url.js");

function createPostgresUsCompanySourceReader({ query } = {}) {
  async function readUsCompanySources(companyId = "") {
    const id = String(companyId || "").trim();
    if (!id) return [];
    const result = await query(`
      SELECT id, company_id, title, url, source_type, data, created_at
      FROM wiki_us_company_sources
      WHERE company_id = $1
      ORDER BY created_at ASC NULLS LAST, id
    `, [id]);
    return mapSourceRows(result?.rows);
  }

  async function readUsCompanySourcesByCompanyIds(companyIds = []) {
    const ids = Array.from(new Set((Array.isArray(companyIds) ? companyIds : [])
      .map((id) => String(id || "").trim())
      .filter(Boolean)));
    if (!ids.length) return [];
    const result = await query(`
      SELECT id, company_id, title, url, source_type, data, created_at
      FROM wiki_us_company_sources
      WHERE company_id = ANY($1::text[])
      ORDER BY company_id, created_at ASC NULLS LAST, id
    `, [ids]);
    return mapSourceRows(result?.rows);
  }

  return { readUsCompanySources, readUsCompanySourcesByCompanyIds };
}

function mapSourceRows(rows = []) {
  const sources = (Array.isArray(rows) ? rows : []).map(rowToSource).filter(Boolean);
  const unique = new Map();
  for (const source of sources) {
    const canonicalUrl = canonicalizeSearchResultUrl(source.url).toLowerCase();
    const key = canonicalUrl ? `${source.companyId}\u0000${canonicalUrl}` : `id:${source.id}`;
    if (!unique.has(key)) unique.set(key, source);
  }
  return Array.from(unique.values());
}

function rowToSource(row = {}) {
  if (!row?.id) return null;
  const data = row.data && typeof row.data === "object" ? row.data : {};
  return {
    ...data,
    id: row.id,
    companyId: row.company_id || data.companyId || "",
    title: row.title || data.title || "",
    url: row.url || data.url || data.sourceUrl || "",
    sourceType: row.source_type || data.sourceType || data.type || "",
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : data.createdAt || data.extractedAt || ""
  };
}

module.exports = { createPostgresUsCompanySourceReader };
